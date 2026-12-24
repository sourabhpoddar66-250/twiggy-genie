import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env if present, then server/.env if present
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;

export type City = (typeof CITIES)[number];

export const CITY_CENTERS: Record<City, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: "MG Road, Indiranagar, Bengaluru" },
  Mumbai: { lat: 19.0596, lng: 72.8794, defaultAddress: "Bandra West, Mumbai" },
  Delhi: { lat: 28.6225, lng: 77.2146, defaultAddress: "Connaught Place, New Delhi" },
  Hyderabad: { lat: 17.3892, lng: 78.4804, defaultAddress: "Banjara Hills, Hyderabad" },
  Pune: { lat: 18.5116, lng: 73.8745, defaultAddress: "Koregaon Park, Pune" },
  Chennai: { lat: 13.0689, lng: 80.2747, defaultAddress: "T. Nagar, Chennai" },
};

export const HIGH_VALUE_ORDER_THRESHOLD = 2000;
export const DELIVERY_FEE = 30;
export const PACKAGING_FEE = 15;
export const GST_RATE = 0.05;

export const config = {
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || "0.0.0.0",
  databaseUrl: process.env.DATABASE_URL?.trim() || "",
  pgliteDir: path.resolve(__dirname, "../.pgdata"),
  datasetDir: path.resolve(__dirname, "../../data/raw/twiggy_genie_v1"),
  webDistDir: path.resolve(__dirname, "../../web/dist"),
  confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS || 300),
  orderStageSeconds: Number(process.env.ORDER_STAGE_SECONDS || 20),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, ""),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "http://localhost:5173,http://localhost:3001")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};

export interface LlmConfig {
  provider: "gemini" | "groq" | "openrouter" | "openai" | "none";
  apiKey: string;
  baseUrl: string;
  model: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

export function resolveLlmConfig(): LlmConfig {
  const overrideBase = process.env.LLM_BASE_URL?.trim();
  const overrideModel = process.env.LLM_MODEL?.trim();

  if (process.env.GEMINI_API_KEY?.trim()) {
    return {
      provider: "gemini",
      apiKey: process.env.GEMINI_API_KEY.trim(),
      baseUrl: overrideBase || "https://generativelanguage.googleapis.com/v1beta/openai",
      model: overrideModel || "gemini-3.5-flash-lite",
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }
  if (process.env.GROQ_API_KEY?.trim()) {
    return {
      provider: "groq",
      apiKey: process.env.GROQ_API_KEY.trim(),
      baseUrl: overrideBase || "https://api.groq.com/openai/v1",
      model: overrideModel || "llama-3.3-70b-versatile",
      inputCostPer1M: 0.59,
      outputCostPer1M: 0.79,
    };
  }
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    return {
      provider: "openrouter",
      apiKey: process.env.OPENROUTER_API_KEY.trim(),
      baseUrl: overrideBase || "https://openrouter.ai/api/v1",
      model: overrideModel || "google/gemini-3.5-flash-lite",
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return {
      provider: "openai",
      apiKey: process.env.OPENAI_API_KEY.trim(),
      baseUrl: overrideBase || "https://api.openai.com/v1",
      model: overrideModel || "gpt-4o-mini",
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }

  return {
    provider: "none",
    apiKey: "",
    baseUrl: "",
    model: "deterministic-fallback",
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  };
}
