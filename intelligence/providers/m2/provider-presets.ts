import type { ModelCapability } from "../../runtime/index.ts";
import type { ProviderType } from "./provider-types.ts";

export interface ProviderPreset {
  preset_id: string;
  label: string;
  description: string;
  provider_type: Exclude<ProviderType, "local">;
  base_url: string;
  auth_secret_name: string | null;
  model_ids: string[];
  declared_capabilities: ModelCapability[];
  paid_fallback: false;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    preset_id: "litellm_free_proxy",
    label: "LiteLLM free-tier proxy",
    description:
      "Owner-controlled OpenAI-compatible proxy. Put free-tier provider keys in the proxy, never in TEJAURA.",
    provider_type: "openai_compatible",
    base_url: "http://127.0.0.1:4000",
    auth_secret_name: "TEJAURA_LITELLM_PROXY_KEY",
    model_ids: [],
    declared_capabilities: ["chat", "text_generation", "embeddings", "tool_calling"],
    paid_fallback: false,
  },
  {
    preset_id: "ollama_local",
    label: "Ollama local server",
    description: "Local OpenAI-compatible Ollama endpoint. No external network egress.",
    provider_type: "openai_compatible",
    base_url: "http://127.0.0.1:11434",
    auth_secret_name: null,
    model_ids: [],
    declared_capabilities: ["chat", "text_generation"],
    paid_fallback: false,
  },
  {
    preset_id: "vllm_local",
    label: "vLLM local server",
    description: "Local vLLM OpenAI-compatible endpoint for GPU hosts.",
    provider_type: "openai_compatible",
    base_url: "http://127.0.0.1:8000",
    auth_secret_name: null,
    model_ids: [],
    declared_capabilities: ["chat", "text_generation", "embeddings"],
    paid_fallback: false,
  },
  {
    preset_id: "llamacpp_local",
    label: "llama.cpp server",
    description: "Local llama.cpp OpenAI-compatible endpoint for CPU-only hosts.",
    provider_type: "openai_compatible",
    base_url: "http://127.0.0.1:8080",
    auth_secret_name: null,
    model_ids: [],
    declared_capabilities: ["chat", "text_generation"],
    paid_fallback: false,
  },
];
