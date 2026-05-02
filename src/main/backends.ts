import { type ModelInfo, AVAILABLE_MODELS } from '../shared/types'
import { MLX_URL, listLocalModels } from './mlx'

export interface Backend {
  type: 'mlx' | 'ollama'
  baseUrl: string
  isAvailable(): Promise<boolean>
  listModels(): Promise<ModelInfo[]>
}

// ---------------------------------------------------------------------------
// Ollama Backend
// ---------------------------------------------------------------------------

const OLLAMA_URL = 'http://localhost:11434'

class OllamaBackend implements Backend {
  type = 'ollama' as const
  baseUrl = OLLAMA_URL

  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) })
      return res.ok
    } catch {
      return false
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`)
      if (!res.ok) return []
      const data = (await res.json()) as {
        models?: Array<{ name: string; size?: number; details?: { parameter_size?: string } }>
      }
      return (data.models ?? []).map((m) => ({
        name: m.name,
        label: m.name,
        size: formatBytes(m.size ?? 0),
        sizeBytes: m.size ?? 0,
        description: m.details?.parameter_size ?? 'Local Ollama model',
        backend: 'ollama'
      }))
    } catch {
      return []
    }
  }
}

// ---------------------------------------------------------------------------
// MLX Backend
// ---------------------------------------------------------------------------

class MLXBackend implements Backend {
  type = 'mlx' as const

  get baseUrl(): string {
    return MLX_URL
  }

  async isAvailable(): Promise<boolean> {
    try {
      const models = await listLocalModels(this.baseUrl)
      return models.length > 0
    } catch {
      return false
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    // MLX models are static defaults — they show even if not downloaded yet
    return AVAILABLE_MODELS
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createBackends(): { ollama: Backend; mlx: Backend } {
  return {
    ollama: new OllamaBackend(),
    mlx: new MLXBackend()
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}
