import cds from "@sap/cds";
import { getModel } from "./src/model/modelConfig.js";
import { MODELS } from "./util/CONSTANTS.js";

export class BlockedPaymentService extends cds.ApplicationService {
  init() {
    this.on("testModel", async (req) => {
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
