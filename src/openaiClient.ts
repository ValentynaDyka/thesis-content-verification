import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { ZodType } from "zod/v4";
import { usageFromUnknown } from "./cache.js";
import type { UsageFigures } from "./types.js";

export type ImageDetail = "auto" | "low" | "high";

export type LlmSuccess = {
  ok: true;
  parsed: unknown;
  responseId: string | null;
  responseModel: string | null;
  status: string | null;
  outputText: string;
  usage: UsageFigures;
  rawUsage: unknown;
  latencyMs: number;
  attempts: number;
};

export type LlmFailure = {
  ok: false;
  message: string;
  httpStatus: number | null;
  latencyMs: number;
  attempts: number;
};

export type LlmCall = LlmSuccess | LlmFailure;

export function createClient(apiKey: string, timeoutMs: number): OpenAI {
  return new OpenAI({
    apiKey,
    timeout: timeoutMs,
    maxRetries: 0,
  });
}

export async function requestStructured(args: {
  client: OpenAI;
  model: string;
  instructions: string;
  userText: string;
  imageDataUrl: string | null;
  imageDetail: ImageDetail;
  schema: ZodType;
  schemaName: string;
  temperature: number | undefined;
  maxAttempts: number;
  apiKey: string;
}): Promise<LlmCall> {
  const content: Array<
    | { type: "input_text"; text: string }
    | { type: "input_image"; image_url: string; detail: ImageDetail }
  > = [{ type: "input_text", text: args.userText }];
  if (args.imageDataUrl !== null) {
    content.push({
      type: "input_image",
      image_url: args.imageDataUrl,
      detail: args.imageDetail,
    });
  }

  const started = Date.now();
  let attempts = 0;
  let lastMessage = "Запит не виконано.";
  let lastStatus: number | null = null;

  while (attempts < args.maxAttempts) {
    attempts += 1;
    try {
      const response = await args.client.responses.parse({
        model: args.model,
        instructions: args.instructions,
        store: false,
        input: [{ role: "user", content }],
        text: { format: zodTextFormat(args.schema, args.schemaName) },
        ...(args.temperature !== undefined ? { temperature: args.temperature } : {}),
      });
      const latencyMs = Date.now() - started;
      if (response.output_parsed === null || response.output_parsed === undefined) {
        return {
          ok: false,
          message: `Модель не повернула розібрану структуровану відповідь. Статус: ${response.status}. Це не висновок про дотримання вимоги.`,
          httpStatus: null,
          latencyMs,
          attempts,
        };
      }
      if (response.status !== undefined && response.status !== "completed") {
        return {
          ok: false,
          message: `Відповідь Responses API має статус «${response.status}», а не completed. Її не зараховано як перевірку.`,
          httpStatus: null,
          latencyMs,
          attempts,
        };
      }
      return {
        ok: true,
        parsed: response.output_parsed,
        responseId: response.id ?? null,
        responseModel: response.model ?? null,
        status: response.status ?? null,
        outputText: response.output_text ?? "",
        usage: usageFromUnknown(response.usage),
        rawUsage: response.usage ?? null,
        latencyMs,
        attempts,
      };
    } catch (error) {
      lastMessage = redact(errorMessage(error), args.apiKey);
      lastStatus = errorStatus(error);
      const retryable = isRetryable(error);
      if (!retryable || attempts >= args.maxAttempts) {
        return {
          ok: false,
          message: `Запит до Responses API не виконано: ${lastMessage}. Результат не інтерпретовано як відповідність вимозі.`,
          httpStatus: lastStatus,
          latencyMs: Date.now() - started,
          attempts,
        };
      }
      await sleep(backoffMs(attempts));
    }
  }

  return {
    ok: false,
    message: `Запит до Responses API не виконано: ${lastMessage}.`,
    httpStatus: lastStatus,
    latencyMs: Date.now() - started,
    attempts,
  };
}

function backoffMs(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), 8000) + Math.floor(Math.random() * 250);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRetryable(error: unknown): boolean {
  const status = errorStatus(error);
  if (typeof status === "number" && (status === 429 || status >= 500)) {
    return true;
  }
  if (typeof error === "object" && error !== null && "name" in error) {
    const name = String((error as { name: unknown }).name);
    return name === "APIConnectionError" || name === "APIConnectionTimeoutError";
  }
  return false;
}

function errorStatus(error: unknown): number | null {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status: unknown }).status;
    if (typeof status === "number") {
      return status;
    }
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function redact(text: string, secret: string): string {
  if (secret.length === 0) {
    return text;
  }
  return text.split(secret).join("[REDACTED]");
}
