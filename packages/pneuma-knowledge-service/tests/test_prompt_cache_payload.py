"""Prompt caching changes one top-level field in real SDK requests, without network I/O."""

import copy
import json
from types import SimpleNamespace

import httpx
import pytest
from langchain_core.messages import HumanMessage, SystemMessage
from openai import AsyncOpenAI

from pneuma_knowledge_service.wiring import _build_from_name


@pytest.mark.parametrize("spec, expected_model, cached", [
    ("openrouter:anthropic/claude-haiku-5.5", "anthropic/claude-haiku-5.5", True),
    ("openrouter:anthropic/claude-synthetic", "anthropic/claude-synthetic", True),
    ("openrouter:anthropic/synthetic-other", "anthropic/synthetic-other", False),
    ("openrouter:openai/gpt-6-sol", "openai/gpt-6-sol", False),
    ("openrouter:google/synthetic-model", "google/synthetic-model", False),
    ("openai:gpt-6-sol", "gpt-6-sol", False),
])
async def test_cache_control_is_the_only_payload_change(spec, expected_model, cached, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-not-a-credential")
    model = _build_from_name(spec, SimpleNamespace(
        llm_timeout=5, llm_max_retries=0,
        openrouter_api_key="synthetic-not-a-credential",
        openrouter_provider_order="Anthropic" if cached else "",
        openrouter_allow_fallbacks=False,
    ), reasoning_effort="low", max_tokens=256)
    original = copy.deepcopy(model.extra_body)
    messages = [
        SystemMessage(content="Synthetic instruction: report the supplied fact."),
        HumanMessage(content="Synthetic question: what colour is the marker?"),
    ]
    tool = {"type": "function", "function": {
        "name": "read_marker", "description": "Read one synthetic marker.", "strict": True,
        "parameters": {
            "type": "object", "properties": {}, "required": [], "additionalProperties": False,
        },
    }}
    response_format = {"type": "json_schema", "json_schema": {
        "name": "synthetic_answer", "strict": True,
        "schema": {
            "type": "object", "properties": {"answer": {"type": "string"}},
            "required": ["answer"], "additionalProperties": False,
        },
    }}
    requests = []

    def respond(request):
        assert request.url.host == "synthetic.invalid"
        assert request.url.path == "/v1/chat/completions"
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={
            "id": "synthetic-response", "model": expected_model, "created": 1,
            "object": "chat.completion", "choices": [{
                "index": 0, "finish_reason": "stop",
                "message": {"role": "assistant", "content": '{"answer":"blue"}'},
            }],
        })

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        model.root_async_client = AsyncOpenAI(
            api_key="synthetic-not-a-credential", base_url="https://synthetic.invalid/v1",
            http_client=client, max_retries=0,
        )
        model.async_client = model.root_async_client.chat.completions
        without_cache = {k: v for k, v in (original or {}).items() if k != "cache_control"}
        baseline = model.model_copy(update={"extra_body": without_cache or None})
        for candidate in (model, baseline):
            result = await candidate.bind_tools([tool]).bind(response_format=response_format).ainvoke(messages)
            assert json.loads(result.content) == {"answer": "blue"}

    assert len(requests) == 2
    configured, uncached = requests
    assert configured["model"] == expected_model
    assert configured["messages"] == [
        {"role": "system", "content": messages[0].content},
        {"role": "user", "content": messages[1].content},
    ]
    assert configured["tools"] == [tool]
    assert configured["response_format"] == response_format
    assert "extra_body" not in configured
    assert "cache_control" not in uncached
    if cached:
        assert configured["cache_control"] == {"type": "ephemeral"}
        assert configured["reasoning"] == {"effort": "low"}
        assert configured["provider"] == {"order": ["Anthropic"], "allow_fallbacks": False}
    else:
        assert "cache_control" not in configured
    assert {k: v for k, v in configured.items() if k != "cache_control"} == uncached
    assert model.extra_body == original
