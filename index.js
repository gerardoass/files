
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");

const pino = require("pino");

// ================= CONFIGURACIÓN =================

// 1. RECEPCIONISTA: número que recibirá las alertas.
const RECEPTIONIST_NUMBER = "51985505735";

// 2. USUARIO: cuenta que se vinculará y cuyos mensajes
// recibidos serán revisados.
const USER_PHONE_NUMBER = "51925542862";

// Palabras que activan la notificación.
const KEYWORDS = [
  "hola", "buenas", "urgente", "pedido",
  "Hola", "Buenas", "Urgente", "Pedido",
  "Temu", "temu", "TEMU",
  "repartidor", "Repartidor", "REPARTIDOR",
  "delivery", "Delivery", "DELIVERY"
];

// Mensaje enviado al recepcionista.
const NOTIFICATION_TEMPLATE =
  '📩 Nuevo mensaje de WhatsApp\nDe: {sender}\nMensaje: Mamá ya llegó el pedido de Temu dile a tu amigo si lo puede recibir';

// Evita notificar repetidamente por el mismo mensaje.
const processedMessages = new Set();

// =================================================

const logger = pino({ level: "silent" });

let reconnectTimer = null;
let isStarting = false;
let shouldStop = false;

function extractText(message) {
  if (!message) return "";

  const msg =
    message.ephemeralMessage?.message ||
    message.viewOnceMessage?.message ||
    message.viewOnceMessageV2?.message ||
    message.documentWithCaptionMessage?.message ||
    message;

  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.buttonsResponseMessage?.selectedDisplayText ||
    msg.listResponseMessage?.title ||
    msg.templateButtonReplyMessage?.selectedDisplayText ||
    ""
  ).trim();
}

function normalizeNumber(jid) {
  if (!jid) return "desconocido";
  return jid.split("@")[0].split(":")[0];
}

function containsKeyword(text) {
  const normalized = text.toLocaleLowerCase();

  return KEYWORDS.some((word) =>
    normalized.includes(word.toLocaleLowerCase())
  );
}

function validateNumber(number, label) {
  if (!/^\d{8,15}$/.test(number)) {
    throw new Error(
      `Configura correctamente ${label}: utiliza el código de país y solo dígitos.`
    );
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startBot() {
  if (isStarting || shouldStop) return;

  isStarting = true;

  try {
    validateNumber(RECEPTIONIST_NUMBER, "RECEPTIONIST_NUMBER");
    validateNumber(USER_PHONE_NUMBER, "USER_PHONE_NUMBER");

    const { state, saveCreds } =
      await useMultiFileAuthState("./auth_info");

    let version;

    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch (error) {
      console.log(
        "⚠️ No se pudo consultar la última versión de WhatsApp."
      );
      version = undefined;
    }

    const sock = makeWASocket({
      version,
      auth: state,
      logger,
      printQRInTerminal: false,
      browser: ["WhatsApp Bot", "Chrome", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    sock.ev.on("creds.update", saveCreds);

    // Control para solicitar el código una sola vez.
    let pairingCodeRequested = false;
    let pairingCodeInProgress = false;

    // Estado de conexión y emparejamiento.
    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === "connecting") {
        console.log("🔄 Conectando con WhatsApp...");

        // Solicitar código cuando la cuenta todavía no está vinculada.
        if (
          !state.creds.registered &&
          !pairingCodeRequested &&
          !pairingCodeInProgress
        ) {
          pairingCodeInProgress = true;

          try {
            await delay(1500);

            if (shouldStop || state.creds.registered) {
              pairingCodeInProgress = false;
              return;
            }

            const code = await sock.requestPairingCode(
              USER_PHONE_NUMBER
            );

            pairingCodeRequested = true;

            console.log("\n================================");
            console.log("🔐 CÓDIGO DE VINCULACIÓN");
            console.log("================================");
            console.log(`📲 ${code}`);
            console.log("================================");
            console.log(
              "Abre WhatsApp > Dispositivos vinculados."
            );
            console.log(
              "Selecciona Vincular dispositivo > Vincular con número de teléfono."
            );
            console.log("Introduce el código mostrado arriba.");
            console.log("================================\n");

          } catch (error) {
            console.error(
              "❌ No se pudo generar el código:",
              error.message
            );
          } finally {
            pairingCodeInProgress = false;
          }
        }
      }

      if (connection === "open") {
        console.log("✅ WhatsApp conectado correctamente.");
        console.log("🤖 Sistema de alertas activo.");
        console.log(`👤 Usuario vinculado: ${USER_PHONE_NUMBER}`);
        console.log(`📨 Recepcionista: ${RECEPTIONIST_NUMBER}`);
        console.log("🔎 Esperando mensajes...");
      }

      if (connection === "close") {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode;

        const loggedOut =
          statusCode === DisconnectReason.loggedOut;

        console.log(
          "⚠️ Conexión cerrada. Código:",
          statusCode ?? "desconocido"
        );

        isStarting = false;

        if (loggedOut) {
          console.log(
            "🔒 Sesión cerrada. Será necesario vincular nuevamente."
          );
          return;
        }

        if (!shouldStop) {
          console.log("🔁 Reconectando en 5 segundos...");

          clearTimeout(reconnectTimer);

          reconnectTimer = setTimeout(() => {
            startBot().catch((error) => {
              console.error(
                "❌ Error al reconectar:",
                error.message
              );
            });
          }, 5000);
        }
      }
    });

    // Revisión de mensajes recibidos por la cuenta vinculada.
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages) {
        try {
          if (!msg.message || msg.key.fromMe) continue;

          const messageId = msg.key.id;

          if (
            !messageId ||
            processedMessages.has(messageId)
          ) {
            continue;
          }

          const text = extractText(msg.message);

          if (!text || !containsKeyword(text)) continue;

          processedMessages.add(messageId);

          if (processedMessages.size > 1000) {
            const oldest =
              processedMessages.values().next().value;

            processedMessages.delete(oldest);
          }

          const sender = normalizeNumber(
            msg.key.participant || msg.key.remoteJid
          );

          const destinationJid =
            `${RECEPTIONIST_NUMBER}@s.whatsapp.net`;

          const notification = NOTIFICATION_TEMPLATE
            .replace("{sender}", sender)
            .replace("{message}", text.slice(0, 1500));

          await sock.sendMessage(destinationJid, {
            text: notification,
          });

          console.log(
            `📨 Alerta enviada al recepcionista. Remitente: ${sender}`
          );

        } catch (error) {
          console.error(
            "❌ Error procesando mensaje:",
            error.message
          );
        }
      }
    });

  } catch (error) {
    console.error(
      "❌ No se pudo iniciar el bot:",
      error.message
    );

    isStarting = false;

    if (!shouldStop) {
      clearTimeout(reconnectTimer);

      reconnectTimer = setTimeout(() => {
        startBot();
      }, 5000);
    }
  }
}

// Cierre seguro.
process.on("SIGINT", () => {
  console.log("\nDeteniendo el bot...");
  shouldStop = true;
  clearTimeout(reconnectTimer);
  process.exit(0);
});

process.on("SIGTERM", () => {
  shouldStop = true;
  clearTimeout(reconnectTimer);
  process.exit(0);
});

startBot();
