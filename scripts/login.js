import "dotenv/config";
import input from "input";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
if (!apiId || !apiHash) {
  console.error("Set TELEGRAM_API_ID and TELEGRAM_API_HASH in your local .env first.");
  process.exit(1);
}
const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 5 });
await client.start({
  phoneNumber: async () => await input.text("Phone number (international format): "),
  password: async () => await input.text("Telegram 2FA password (if enabled): "),
  phoneCode: async () => await input.text("Telegram login code: "),
  onError: err => console.error(err)
});
console.log("\nCopy this session into Render as TELEGRAM_SESSION. Do not share it:\n");
console.log(client.session.save());
await client.disconnect();
