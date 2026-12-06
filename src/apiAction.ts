import { INPUT_POLICY_VERSION, promptVersionFor, selectorVersionFor } from "./constants.js";
import type { Dataset } from "./dataset.js";
import { toCheckerMaterial } from "./dataset.js";
import { makeCacheKey } from "./cache.js";
import { loadImage } from "./imageFile.js";
import { multiCheckSchema, singleCheckSchema } from "./modelSchema.js";
import { buildUserText, instructionsFor } from "./prompts.js";
import type { Phase, PlannedAction, SelectorMode } from "./types.js";
import type { ZodType } from "zod/v4";

export type PreparedApiAction = {
  ok: true;
  instructions: string;
  userText: string;
  schema: ZodType;
  schemaName: string;
  imageDataUrl: string | null;
  imageSha256: string | null;
  cacheKey: string;
};

export type RejectedApiAction = {
  ok: false;
  message: string;
};

export function prepareApiAction(args: {
  dataset: Dataset;
  action: PlannedAction;
  phase: Phase;
  requestedModel: string;
  temperature: number | undefined;
  imageDetail: "auto" | "low" | "high";
  selectorMode?: SelectorMode;
}): PreparedApiAction | RejectedApiAction {
  const selectorMode = args.selectorMode ?? "legacy";
  const material = args.dataset.materials.find((item) => item.id === args.action.material_id);
  if (material === undefined) {
    return { ok: false, message: `Невідомий матеріал ${args.action.material_id}.` };
  }
  const requirements = args.action.requirement_ids.map((id) => {
    const requirement = args.dataset.requirements.get(id);
    if (requirement === undefined) {
      return undefined;
    }
    return requirement;
  });
  if (requirements.some((item) => item === undefined)) {
    return { ok: false, message: "У дії є невідомий ідентифікатор вимоги." };
  }
  const definedRequirements = requirements.filter((item): item is NonNullable<typeof item> => item !== undefined);

  let imageDataUrl: string | null = null;
  let imageSha256: string | null = null;
  if (args.action.modality === "multimodal" && material.image !== null) {
    try {
      const image = loadImage(args.dataset.dataDir, material.image);
      imageDataUrl = image.dataUrl;
      imageSha256 = image.sha256;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, message };
    }
  }

  const checkerMaterial = toCheckerMaterial(material);
  const promptVersion = promptVersionFor(selectorMode);
  const instructions = instructionsFor(selectorMode);
  const userText = buildUserText(
    checkerMaterial,
    definedRequirements,
    imageDataUrl !== null,
    promptVersion,
    selectorMode === "legacy",
  );
  const schemaName = args.action.requirement_ids.length === 1 ? "requirement_check" : "requirement_check_set";
  const onlyId = args.action.requirement_ids[0];
  const schema =
    args.action.requirement_ids.length === 1 && onlyId !== undefined
      ? singleCheckSchema(onlyId)
      : multiCheckSchema(args.action.requirement_ids);

  const cacheIdentity = {
    phase: args.phase,
    method: args.action.method,
    requestedModel: args.requestedModel,
    promptVersion,
    selectorVersion: selectorVersionFor(selectorMode),
    inputPolicyVersion: INPUT_POLICY_VERSION,
    temperature: args.temperature ?? null,
    imageDetail: args.imageDetail,
    instructions,
    userText,
    imageSha256,
    schemaName,
    requirementIds: args.action.requirement_ids,
  };
  const cacheKey = makeCacheKey(
    selectorMode === "universal" ? { ...cacheIdentity, selectorMode: "universal" } : cacheIdentity,
  );

  return {
    ok: true,
    instructions,
    userText,
    schema,
    schemaName,
    imageDataUrl,
    imageSha256,
    cacheKey,
  };
}
