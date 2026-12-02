import type { EngineStage } from "@/engine/types";
import { pickLocalized } from "@/lib/engineConsole";
import { engineSettings } from "@/i18n/engineSettings";
import type { TFunction } from "@/lib/useT";

export function settingValueLabel(stageId: string, key: string, value: string, t: TFunction): string {
  const message = `engineSettings.${stageId}.${key}.${value}` as keyof typeof engineSettings.en;
  return message in engineSettings.en ? t(message) : value;
}

export function stageSettingLabel(stage: EngineStage, locale: string, t: TFunction): string {
  if (stage.id === "recall" || stage.id === "compile" || stage.id === "persona") {
    return t(`engineSettings.task.${stage.id}`);
  }
  return pickLocalized(stage.title, locale);
}
