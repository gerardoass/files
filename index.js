
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");

const pino = require("pino");

// ================= CONFIGURACIÓN =================

// Configura estos valores en las variables de entorno de Wispbyte.
const RECEPTIONIST_NUMBER = process.env.RECEPTIONIST_NUMBER || "51985505735";
const USER_PHONE_NUMBER = process.env.USER_PHONE_NUMBER || "51985505735";

const KEYWORDS = [
  "hola",
  "buenas",
  "urgente",
  "pedido",
  "temu",
  "repartidor",
  "delivery",
  "Hola",
  "Buenas",
  "Urgente",
  "Pedido",
  "Temu",
  "Repartidor",
  "Delivery"
];

// Mensaje que recibirá el recepcionista.
const NOTIFICATION_TEMPLATE =
  "📩 Nuevo mensaje de WhatsApp\nDe: {sender}\nMensaje: Mamá ya llegó el pedido de Temu dile a tu amigo si lo puede recibir";

// ================================================

const logger = pino({ level: "warn" });

const processedMessages = new Set();
const pendingMessages = new Set();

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
      `Configura correctamente ${label} en las variables de entorno de Wispbyte. Usa el código de país y solo dígitos.`
    );
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scheduleReconnect() {
  if (shouldStop || reconnectTimer) return;

  console.log("🔁 Reconectando en 5 segundos...");

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;

    startBot().catch((error) => {
      console.error("❌ Error al reconectar:", error.message);
    });
  }, 5000);
}

function logDisconnectError(error, statusCode) {
  console.error("========== DETALLES DE DESCONEXIÓN ==========");
  console.error("Código:", statusCode ?? "desconocido");
  console.error("Nombre:", error?.name ?? "desconocido");
  console.error("Mensaje:", error?.message ?? "Sin mensaje");

  if (error?.output) {
    console.error("Código de salida:", error.output.statusCode);
    console.error("Respuesta:", error.output.payload);
  }

  if (error?.data) {
    console.error("Datos adicionales:", error.data);
  }

  if (error?.stack) {
    console.error("Stack:", error.stack);
  }

  console.error("==============================================");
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
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;

      console.log("📦 Versión de WhatsApp:", version.join("."));
    } catch (error) {
      console.log(
        "⚠️ No se pudo consultar la última versión de WhatsApp."
      );
      console.log("Detalle:", error.message);
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      printQRInTerminal: false,
      browser: ["WhatsApp Bot", "Chrome", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    sock.ev.on("creds.update", saveCreds);

    let pairingCodeRequested = false;
    let pairingCodeInProgress = false;
    let socketClosed = false;

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === "connecting") {
        console.log("🔄 Conectando con WhatsApp...");

        if (
          !state.creds.registered &&
          !pairingCodeRequested &&
          !pairingCodeInProgress
        ) {
          pairingCodeInProgress = true;

          try {
            await delay(1500);

            if (
              shouldStop ||
              socketClosed ||
              state.creds.registered
            ) {
              return;
            }

            const code = await sock.requestPairingCode(
              USER_PHONE_NUMBER
            );

            if (socketClosed || shouldStop) return;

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
        console.log("👤 Cuenta supervisada conectada.");
        console.log("📨 Recepcionista configurado.");
        console.log("🔎 Esperando mensajes...");
      }

      if (connection === "close") {
        socketClosed = true;

        const disconnectError = lastDisconnect?.error;

        const statusCode =
          disconnectError?.output?.statusCode ??
          disconnectError?.data?.statusCode;

        const loggedOut =
          statusCode === DisconnectReason.loggedOut;

        console.log("⚠️ Conexión cerrada.");

        logDisconnectError(disconnectError, statusCode);

        isStarting = false;

        if (loggedOut) {
          console.log(
            "🔒 WhatsApp rechazó o cerró la sesión."
          );
          console.log(
            "⚠️ Será necesario revisar la sesión y vincular nuevamente si corresponde."
          );
          console.log(
            "No se repetirá la vinculación automáticamente."
          );

          return;
        }

        if (!shouldStop) {
          scheduleReconnect();
        }
      }
    });

    // ============== MENSAJES ENTRANTES ==============

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages) {
        const messageId = msg.key?.id;
        const remoteJid = msg.key?.remoteJid;

        try {
          if (!msg.message || msg.key?.fromMe) continue;
          if (!messageId || !remoteJid) continue;

          if (
            remoteJid === "status@broadcast" ||
            remoteJid.endsWith("@broadcast")
          ) {
            continue;
          }

          // Evita duplicados incluso si llegan de distintos chats.
          const uniqueId = `${remoteJid}:${messageId}`;

          if (
            processedMessages.has(uniqueId) ||
            pendingMessages.has(uniqueId)
          ) {
            continue;
          }

          const messageText = extractText(msg.message);

          if (!messageText || !containsKeyword(messageText)) {
            continue;
          }

          pendingMessages.add(uniqueId);

          const sender = normalizeNumber(
            msg.key.participant || remoteJid
          );

          const destinationJid =
            `${RECEPTIONIST_NUMBER}@s.whatsapp.net`;

          const notification = NOTIFICATION_TEMPLATE.replace(
            "{sender}",
            sender
          );

          await sock.sendMessage(destinationJid, {
            text: notification,
          });

          processedMessages.add(uniqueId);

          // Mantiene limitado el tamaño de la memoria.
          if (processedMessages.size > 1000) {
            const oldest =
              processedMessages.values().next().value;

            processedMessages.delete(oldest);
          }

          console.log(
            `📨 Alerta enviada correctamente. Remitente: ${sender}`
          );
        } catch (error) {
          console.error(
            "❌ Error procesando mensaje:",
            error.message
          );
        } finally {
          if (messageId && remoteJid) {
            pendingMessages.delete(`${remoteJid}:${messageId}`);
          }
        }
      }
    });
  } catch (error) {
    console.error("❌ No se pudo iniciar el bot:", error.message);

    isStarting = false;

    if (!shouldStop) {
      scheduleReconnect();
    }
  }
}

// ================= CIERRE SEGURO =================

function stopBot() {
  if (shouldStop) return;

  console.log("\n🛑 Deteniendo el bot...");

  shouldStop = true;
  isStarting = false;

  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  process.exit(0);
}

process.on("SIGINT", stopBot);
process.on("SIGTERM", stopBot);

// ================= INICIAR =================

console.log("================================");
console.log("🤖 INICIANDO BOT DE WHATSAPP");
console.log("================================");

startBot();
