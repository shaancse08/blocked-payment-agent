import { OrchestrationClient } from "@sap-ai-sdk/orchestration";
import type { ModelName } from "../../util/CONSTANTS.js";

export const getModel = (modelName: ModelName, temperature = 0) => {
  return new OrchestrationClient(
    {
      promptTemplating: {
        model: {
          name: modelName,
          params: { temperature },
        },
      },
    },
    {
      resourceGroup: process.env.AICORE_RESOURCE_GROUP ?? "default",
    }
  );
};