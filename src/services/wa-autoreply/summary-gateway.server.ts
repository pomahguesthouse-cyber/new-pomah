import { GatewayError, streamChatCompletion } from "@lovable.dev/ai-gateway";
import { reportAiGatewayFailureAsync } from "@/services/ai-credit-alert";
import { DEFAULT_SUMMARY_LOVABLE_MODEL } from "./summary-model";

export interface SummaryGatewayMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Konsumsi sampai selesai; kegagalan tidak diputar ulang dengan model yang lebih mahal. */
export async function generateGatewaySummaryText(
  messages: SummaryGatewayMessage[],
  options: { json?: boolean; maxTokens?: number } = {},
): Promise<string | null> {
  try {
    const stream = await streamChatCompletion({
      model: DEFAULT_SUMMARY_LOVABLE_MODEL,
      messages,
      temperature: 0.2,
      ...(options.json ? { response_format: { type: "json_object" as const } } : {}),
      ...(options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens }),
    });
    const parts: string[] = [];
    for await (const event of stream) {
      if ("choices" in event) {
        for (const choice of event.choices) {
          if (choice.delta.content) parts.push(choice.delta.content);
        }
      }
    }
    return parts.join("").trim() || null;
  } catch (error) {
    if (error instanceof GatewayError) {
      console.error("[SessionSummarizer] Gateway failed", error.code, error.ids);
      if (error.httpStatus !== undefined) {
        reportAiGatewayFailureAsync(error.httpStatus, error.message, "wa_summary");
      }
    } else {
      console.error("[SessionSummarizer] Summary failed", error);
    }
    return null;
  }
}
