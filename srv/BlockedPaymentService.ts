import "dotenv/config";
import cds from "@sap/cds";
import { getModel } from "./src/model/modelConfig.js";
import { MODELS } from "./util/CONSTANTS.js";
import {
  handleAnalyzeBlockedInvoice,
  handleApproveBlockedInvoice,
} from "./src/handler/blockedPaymentHandler.js";

export class BlockedPaymentService extends cds.ApplicationService {
  init() {
    this.on("analyzeBlockedInvoice", handleAnalyzeBlockedInvoice);
    this.on("approveBlockedInvoice", handleApproveBlockedInvoice);

    this.on("testModel", async () => {
      const oModel = getModel(MODELS.GPT_4O_MINI, 0.5);
      const response = await oModel.chatCompletion({
        messages: [
          {
            role: "system",
            content: "You are a helpful assistant.",
          },
          {
            role: "user",
            content: "Hello, How are you?",
          },
        ],
      });

      return response.getContent();
    });

    return super.init();
  }
}
