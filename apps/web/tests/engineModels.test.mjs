import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const [schema, state, history] = await Promise.all(
  ["schema", "state", "history"].map(async (name) => JSON.parse(
    await readFile(new URL(`../src/engine/fixtures/${name}.json`, import.meta.url), "utf8"),
  )),
);

const expected = {
  compile: "openrouter:anthropic/claude-haiku-5.5",
  recall: "openrouter:anthropic/claude-haiku-5.5",
  live_pick: "openrouter:anthropic/claude-haiku-5.5",
  live_discover: "openrouter:openai/gpt-6-sol",
  live_web_search_model: "anthropic/claude-haiku-5.5",
};

function modelFromFile(content, key) {
  return content.match(new RegExp(`^${key}: (.+)$`, "m"))?.[1];
}

test("the demo's resolved models and editable engine file agree on each role", () => {
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(state.values[`models.${key}`], value, key);
    assert.equal(modelFromFile(state.files["engine.yaml"], key), value, key);
  }
  assert.equal(state.values["models.pricing"], "", "the demo must not invent a rate card");
});

test("the optional search schema uses the provider-native OpenRouter model ID", () => {
  const models = schema.stages.find((stage) => stage.id === "models");
  assert.equal(models.knobs.find((knob) => knob.key === "live_web_search_model").default,
    expected.live_web_search_model);
});

test("loading a synthetic demo version preserves the same model-role defaults", () => {
  for (const files of Object.values(history.snapshots)) {
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(modelFromFile(files["engine.yaml"], key), value, key);
    }
  }
});
