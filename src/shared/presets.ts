import type { ProviderPreset } from './types'

/**
 * Known providers. Most speak the OpenAI chat-completions dialect, so one adapter covers them.
 * Base URLs checked December 2026; providers change these, so users can edit them in Settings.
 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    needsKey: true,
    local: false,
    docsUrl: 'https://console.anthropic.com/settings/keys',
    hint: 'Claude models. Needs an API key from the Anthropic Console.',
    suggestedModels: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
  },
  {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    needsKey: true,
    local: false,
    docsUrl: 'https://platform.openai.com/api-keys',
    hint: 'GPT models. Needs an API key from the OpenAI platform.'
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    kind: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    needsKey: true,
    local: false,
    docsUrl: 'https://aistudio.google.com/apikey',
    hint: 'Gemini models through Google’s OpenAI-compatible endpoint.'
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    kind: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    needsKey: true,
    local: false,
    docsUrl: 'https://console.x.ai',
    hint: 'Grok models. Needs an xAI API key.'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    needsKey: true,
    local: false,
    docsUrl: 'https://openrouter.ai/keys',
    hint: 'One key for hundreds of models from many companies.'
  },
  {
    id: 'ollama-cloud',
    label: 'Ollama Cloud',
    kind: 'openai-compatible',
    baseUrl: 'https://ollama.com/v1',
    needsKey: true,
    local: false,
    docsUrl: 'https://ollama.com/settings/keys',
    hint: 'Larger open models hosted by Ollama.'
  },
  {
    id: 'ollama',
    label: 'Ollama (on this computer)',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    needsKey: false,
    local: true,
    docsUrl: 'https://ollama.com/download',
    hint: 'Private and free. Install Ollama, then pull a model.'
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (on this computer)',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:1234/v1',
    needsKey: false,
    local: true,
    docsUrl: 'https://lmstudio.ai',
    hint: 'Private and free. Start the local server in LM Studio’s Developer tab.'
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp server (on this computer)',
    kind: 'openai-compatible',
    baseUrl: 'http://localhost:8080/v1',
    needsKey: false,
    local: true,
    docsUrl: 'https://github.com/ggml-org/llama.cpp',
    hint: 'Run llama-server with a GGUF model.'
  }
]

export const CUSTOM_PRESET_ID = 'custom'

export function findPreset(id: string | null | undefined): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id)
}
