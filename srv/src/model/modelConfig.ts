import { ChatOpenAI } from "@langchain/openai";
import type { ModelName } from "../../util/CONSTANTS.js";

export interface ChatMessageInput {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Factory returning an OpenAI-backed chat client (via @langchain/openai)
 * using the `OPENAI_API_KEY` environment variable.
 *
 * Exposes `chatCompletion({ messages })` -> `{ getContent() }` so all callers
 * (LangGraph nodes & service actions) stay provider-agnostic.
 */
export const getModel = (modelName: ModelName, temperature = 0) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY in environment (.env).");
  }

  const llm = new ChatOpenAI({
    model: modelName,
    temperature,
    apiKey,
  });

  return {
    llm,
    async chatCompletion(input: { messages: ChatMessageInput[] }) {
      const response = await llm.invoke(
        input.messages.map((m) => [m.role, m.content] as [string, string])
      );
      const text =
        typeof response.content === "string"
          ? response.content
          : JSON.stringify(response.content);

      return {
        getContent: () => text,
      };
    },
  };
};
