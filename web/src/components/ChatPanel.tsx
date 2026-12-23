import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  ChatMessage,
  ContextualSuggestion,
  OrderPreview,
  OrderRecord,
  ToolTraceEntry,
  UserProfile,
} from "../types";

interface Props {
  user: UserProfile;
  messages: ChatMessage[];
  sending: boolean;
  suggestion: ContextualSuggestion | null;
  onSend: (text: string) => void;
  onClearChat: () => void;
  onConfirmOrder: (preview: OrderPreview, highValueConfirmed: boolean) => void;
  onCancelOrder: (orderId: string) => void;
}

const STARTER_PROMPTS = [
  "order something spicy under ₹300 that arrives in 30 minutes, no peanuts",
  "300 ke andar kuch spicy veg bhej do",
  "something nice",
  "order from R007, whatever they recommend",
  "make it two",
  "swap for something less spicy",
];

function renderSimpleMarkdown(text: string) {
  // Lightweight safe renderer for bold, inline code, quotes, and bullet lines
  const lines = text.split("\n");
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    const isQuote = trimmed.startsWith(">");
    const isBullet = trimmed.startsWith("- ");
    const cleanLine = isQuote ? trimmed.slice(1).trim() : isBullet ? trimmed.slice(2) : line;

    const parts = cleanLine.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((part, pIdx) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return (
          <strong key={pIdx} className="font-semibold text-[#1f1a17]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={pIdx}
            className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-800 text-[12px] font-mono border border-orange-100"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith("*") && part.endsWith("*")) {
        return (
          <em key={pIdx} className="italic">
            {part.slice(1, -1)}
          </em>
        );
      }
      return <span key={pIdx}>{part}</span>;
    });

    if (isQuote) {
      return (
        <div
          key={idx}
          className="my-1.5 pl-3 py-1 border-l-2 border-emerald-400 bg-emerald-50/70 rounded-r-lg text-xs text-emerald-900"
        >
          {parts}
        </div>
      );
    }
    if (isBullet) {
      return (
        <div key={idx} className="flex gap-2 items-start my-0.5 pl-1">
          <span className="text-orange-500 mt-1.5 w-1.5 h-1.5 rounded-full bg-orange-400 shrink-0" />
          <span>{parts}</span>
        </div>
      );
    }
    return (
      <div key={idx} className={trimmed === "" ? "h-2" : "leading-relaxed"}>
        {parts}
      </div>
    );
  });
}

function ToolTraceAccordion({ trace }: { trace: ToolTraceEntry[] }) {
  const [expanded, setExpanded] = useState(false);
  const blockedCount = trace.filter((t) => t.guardrailBlocked).length;

  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#f4efe8] hover:bg-[#ebe3d8] text-[11px] font-medium text-stone-700 transition cursor-pointer"
      >
        {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <Wrench className="w-3 h-3 text-orange-600" />
        <span>
          {trace.length} MCP tool call{trace.length === 1 ? "" : "s"}
        </span>
        {blockedCount > 0 && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
            <ShieldAlert className="w-2.5 h-2.5" />
            {blockedCount} blocked
          </span>
        )}
      </button>

      {expanded && (
        <div className="mt-2 space-y-1.5 bg-[#faf7f2] border border-[#eae2d6] rounded-xl p-2.5">
          {trace.map((t, idx) => (
            <div
              key={idx}
              className={`rounded-lg p-2 text-[11px] border ${
                t.guardrailBlocked
                  ? "bg-amber-50/70 border-amber-200"
                  : t.ok
                    ? "bg-white border-[#ece6dd]"
                    : "bg-red-50/70 border-red-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono font-semibold text-[#1f1a17]">
                  {t.guardrailBlocked ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : t.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                  )}
                  <span>{t.tool}</span>
                </div>
                <span className="text-stone-400 text-[10px]">{t.durationMs}ms</span>
              </div>
              <div className="text-stone-600 mt-1">{t.summary}</div>
              {Object.keys(t.args || {}).length > 0 && (
                <div className="mt-1 font-mono text-[10px] text-stone-400 break-all">
                  args: {JSON.stringify(t.args)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function InlinePreviewCard({
  preview,
  onConfirm,
}: {
  preview: OrderPreview;
  onConfirm: (preview: OrderPreview, highValueConfirmed: boolean) => void;
}) {
  const [ackStep, setAckStep] = useState(false);

  return (
    <div className="mt-3 rounded-2xl border border-orange-200 bg-gradient-to-br from-orange-50/80 to-white p-3.5">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-orange-900">
          <ShieldCheck className="w-4 h-4 text-orange-600" />
          Order Preview · {preview.cart.restaurantName}
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white border border-orange-200 text-orange-700">
          {preview.confirmationId}
        </span>
      </div>

      <div className="space-y-1 text-xs text-stone-700 mb-2.5">
        {preview.cart.items.map((item) => (
          <div key={item.dishId} className="flex justify-between">
            <span>
              {item.quantity}× {item.dishName}
            </span>
            <span className="font-medium">₹{item.lineTotal}</span>
          </div>
        ))}
        <div className="border-t border-orange-100 pt-1.5 flex justify-between font-semibold text-[#1f1a17]">
          <span>Total (incl. fees & GST)</span>
          <span>
            ₹{preview.cart.total} · ~{preview.cart.etaMinutes} min
          </span>
        </div>
      </div>

      {preview.warnings.length > 0 && (
        <div className="mb-2.5 space-y-1">
          {preview.warnings.map((w, i) => (
            <div
              key={i}
              className="flex items-start gap-1.5 text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-2.5 py-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {preview.requiresHighValueAck && !ackStep ? (
        <button
          type="button"
          onClick={() => setAckStep(true)}
          className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition cursor-pointer"
        >
          Acknowledge ₹{preview.cart.total} (&gt; ₹2,000) — Step 1 of 2
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onConfirm(preview, preview.requiresHighValueAck)}
          className="w-full py-2 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white text-xs font-semibold transition cursor-pointer"
        >
          {preview.requiresHighValueAck
            ? `Confirm & Place High-Value Order (₹${preview.cart.total})`
            : `Yes, Place Order (₹${preview.cart.total})`}
        </button>
      )}
    </div>
  );
}

function InlineOrderTracker({
  order,
  onCancel,
}: {
  order: OrderRecord;
  onCancel: (id: string) => void;
}) {
  const isLive = order.status !== "DELIVERED" && order.status !== "CANCELLED";
  const stageLabels: Record<string, string> = {
    PLACED: "Placed",
    ACCEPTED: "Accepted",
    PREPARING: "Preparing",
    OUT_FOR_DELIVERY: "On the way",
    DELIVERED: "Delivered",
  };

  return (
    <div className="mt-3 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/70 to-white p-3.5">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
          {isLive && <span className="w-2 h-2 rounded-full bg-emerald-500 pulse-dot" />}
          <span>
            {order.id} · {order.restaurantName}
          </span>
        </div>
        <span
          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
            order.status === "CANCELLED"
              ? "bg-red-100 text-red-700"
              : order.status === "DELIVERED"
                ? "bg-emerald-100 text-emerald-800"
                : "bg-orange-100 text-orange-800"
          }`}
        >
          {order.status.replace(/_/g, " ")}
        </span>
      </div>

      {order.status !== "CANCELLED" && (
        <div className="grid grid-cols-5 gap-1 mb-2.5">
          {order.statusHistory.map((st) => (
            <div key={st.status} className="text-center">
              <div
                className={`h-1.5 rounded-full mb-1 transition-all ${
                  st.completed || st.active ? "bg-emerald-500" : "bg-stone-200"
                }`}
              />
              <span
                className={`text-[9px] block leading-tight ${
                  st.active
                    ? "font-bold text-emerald-800"
                    : st.completed
                      ? "text-emerald-700"
                      : "text-stone-400"
                }`}
              >
                {stageLabels[st.status] || st.status}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between text-[11px] text-stone-600">
        <span>
          ₹{order.total} · ETA ~{order.etaMinutes} min · {order.deliveryAddress}
        </span>
        {order.canCancel && (
          <button
            type="button"
            onClick={() => onCancel(order.id)}
            className="text-red-600 hover:text-red-700 font-medium underline shrink-0 ml-2 cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatPanel({
  user,
  messages,
  sending,
  suggestion,
  onSend,
  onClearChat,
  onConfirmOrder,
  onCancelOrder,
}: Props) {
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceOutput, setVoiceOutput] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastSpokenIdRef = useRef<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Bonus: Read Genie replies aloud when voice output is enabled
  useEffect(() => {
    if (!voiceOutput || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const last = messages[messages.length - 1];
    if (last && last.role === "assistant" && !last.streaming && last.id !== lastSpokenIdRef.current) {
      lastSpokenIdRef.current = last.id;
      const plain = last.content.replace(/[*`>#]/g, "").slice(0, 320);
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(plain);
      utter.lang = "en-IN";
      window.speechSynthesis.speak(utter);
    }
  }, [messages, voiceOutput]);

  const toggleMic = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input requires Chrome or Edge (Web Speech API).");
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || "";
      if (transcript) {
        setInput(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput("");
    onSend(trimmed);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Contextual Time-of-Day + Weather Banner (Bonus) */}
      {suggestion && (
        <div className="px-4 lg:px-6 pt-3 shrink-0">
          <div className="rounded-2xl bg-gradient-to-r from-[#fff4ec] via-white to-[#f6f9f6] border border-[#eee3d6] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-stone-700">
              {suggestion.weather.isRainy ? (
                <CloudRain className="w-4 h-4 text-sky-600 shrink-0" />
              ) : (
                <Sun className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span>
                <strong className="text-[#1f1a17]">
                  {suggestion.mealPeriod} · {suggestion.weather.tempC}°C{" "}
                  {suggestion.weather.condition}:
                </strong>{" "}
                {suggestion.tagline}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {suggestion.picks.slice(0, 2).map((pick) => (
                <button
                  key={pick.dishId}
                  type="button"
                  onClick={() => onSend(pick.prompt)}
                  className="px-2.5 py-1 rounded-full bg-white hover:bg-orange-50 border border-orange-200 text-[11px] font-medium text-orange-800 transition cursor-pointer"
                >
                  {pick.dishName} · ₹{pick.price}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-4 space-y-4">
        {messages.length === 0 ? (
          <div className="max-w-xl mx-auto py-8 text-center">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 flex items-center justify-center shadow-lg shadow-orange-500/20 mb-4">
              <Sparkles className="w-7 h-7 text-white" />
            </div>
            <h2 className="text-xl font-bold text-[#1f1a17]">
              Hi {user.name.split(" ")[0]}, what are you craving?
            </h2>
            <p className="text-sm text-stone-500 mt-1.5 max-w-md mx-auto">
              I'm connected to Twiggy's live <code className="text-orange-700 font-mono text-xs">/mcp</code>{" "}
              server. Your <strong>{user.diet}</strong> profile
              {user.allergens.length > 0 && (
                <> and blocked allergens (<strong>{user.allergens.join(", ")}</strong>)</>
              )}{" "}
              are enforced in backend code on every call.
            </p>

            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSend(p)}
                  className="px-3.5 py-2 rounded-2xl bg-white hover:bg-orange-50 border border-[#e6ddd1] hover:border-orange-300 text-xs text-stone-700 text-left transition shadow-xs cursor-pointer"
                >
                  "{p}"
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[90%] lg:max-w-[82%] rounded-2xl px-4 py-3 text-sm ${
                  msg.role === "user"
                    ? "bg-[#1f1a17] text-white rounded-br-sm"
                    : "bg-white border border-[#ece6dd] text-stone-800 rounded-bl-sm shadow-xs"
                }`}
              >
                {msg.role === "assistant" && msg.toolTrace && msg.toolTrace.length > 0 && (
                  <ToolTraceAccordion trace={msg.toolTrace} />
                )}

                <div>
                  {msg.role === "user" ? (
                    msg.content
                  ) : msg.content ? (
                    renderSimpleMarkdown(msg.content)
                  ) : msg.streaming ? (
                    <span className="inline-flex items-center gap-1.5 text-stone-400 text-xs">
                      <span className="w-1.5 h-1.5 rounded-full bg-orange-400 pulse-dot" />
                      Calling MCP tools...
                    </span>
                  ) : null}
                </div>

                {msg.role === "assistant" && msg.preview && (
                  <InlinePreviewCard preview={msg.preview} onConfirm={onConfirmOrder} />
                )}

                {msg.role === "assistant" && msg.order && (
                  <InlineOrderTracker order={msg.order} onCancel={onCancelOrder} />
                )}

                {msg.role === "assistant" && !msg.streaming && msg.latencyMs !== undefined && (
                  <div className="mt-2 pt-1.5 border-t border-stone-100 flex items-center gap-2 text-[10px] text-stone-400">
                    <span>{msg.engine || "mcp"}</span>
                    <span>·</span>
                    <span>{msg.latencyMs}ms</span>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="p-3 lg:px-6 lg:pb-5 border-t border-[#ece6dd] bg-white/80 backdrop-blur shrink-0">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleMic}
            className={`p-2.5 rounded-xl border transition shrink-0 cursor-pointer ${
              listening
                ? "bg-red-500 border-red-500 text-white animate-pulse"
                : "bg-[#f7f3ee] border-[#e5ddd2] text-stone-600 hover:bg-[#ede6dc]"
            }`}
            title="Voice ordering (Speech-to-Text)"
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask in English or Hinglish… e.g. 'spicy veg under ₹300, no peanuts'"
            disabled={sending}
            className="flex-1 px-4 py-2.5 rounded-xl border border-[#dfd7cd] bg-white text-sm focus:outline-none focus:border-orange-500 disabled:opacity-60"
          />

          <button
            type="button"
            onClick={() => setVoiceOutput((v) => !v)}
            className={`p-2.5 rounded-xl border transition shrink-0 cursor-pointer ${
              voiceOutput
                ? "bg-orange-50 border-orange-300 text-orange-700"
                : "bg-[#f7f3ee] border-[#e5ddd2] text-stone-500 hover:bg-[#ede6dc]"
            }`}
            title={voiceOutput ? "Voice replies ON" : "Voice replies OFF"}
          >
            {voiceOutput ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClearChat}
              className="p-2.5 rounded-xl border border-[#e5ddd2] bg-[#f7f3ee] hover:bg-[#ede6dc] text-stone-500 transition shrink-0 cursor-pointer"
              title="Reset chat"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}

          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white font-medium text-sm flex items-center gap-1.5 transition disabled:opacity-50 shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
