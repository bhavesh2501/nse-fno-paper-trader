// Optional Zero-Dependency Telegram Bot Notifier
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from environment variables (GitHub Secrets).

export function isTelegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

export async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { sent: false, skipped: true };

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: String(text).slice(0, 4000),
        disable_web_page_preview: true
      }),
      signal: controller.signal
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) {
      throw new Error(body.description || `HTTP ${res.status}`);
    }
    return { sent: true };
  } catch (err) {
    console.error(`[TELEGRAM WARN] Failed to send alert: ${err.message}`);
    return { sent: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}
