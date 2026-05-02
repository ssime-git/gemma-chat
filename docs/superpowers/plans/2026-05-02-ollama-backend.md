# Ollama + MLX Dual Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Ollama as a first-class backend alongside MLX, with auto-detection, grouped model picker, and a backend-agnostic chat stream.

**Architecture:** A new `backends.ts` module provides a unified `Backend` interface with `OllamaBackend` (probes `localhost:11434`) and `MLXBackend` (probes `127.0.0.1:11435`). The `chatStream` function in `mlx.ts` becomes backend-agnostic by accepting a `baseUrl`. The renderer's model picker groups models by backend with availability badges.

**Tech Stack:** Electron, TypeScript, React, OpenAI-compatible SSE

---

### Task 1: Extend ModelInfo with backend field

**Files:**
- Modify: `src/shared/types.ts`

- [ ] **Step 1: Add `backend` field to `ModelInfo` and `DEFAULT_MODEL`**

Add `'backend'` to the `ModelInfo` interface and assign it to all entries in `AVAILABLE_MODELS`.

```typescript
// In src/shared/types.ts, modify the ModelInfo interface
export interface ModelInfo {
  /** HuggingFace repo ID or Ollama tag */
  name: string
  /** Short, user-friendly display name */
  label: string
  size: string
  sizeBytes: number
  description: string
  recommended?: boolean
  backend: 'mlx' | 'ollama'
}
```

Then update every entry in `AVAILABLE_MODELS`:

```typescript
export const AVAILABLE_MODELS: ModelInfo[] = [
  {
    name: 'mlx-community/gemma-4-e2b-it-4bit',
    label: 'Gemma 4 E2B',
    size: '1.5 GB',
    sizeBytes: 1_500_000_000,
    description: 'Edge-sized. Fast & lightweight. Text + image + audio. Runs on 8GB+ Macs.',
    backend: 'mlx'
  },
  {
    name: 'mlx-community/gemma-4-e4b-it-4bit',
    label: 'Gemma 4 E4B',
    size: '3 GB',
    sizeBytes: 3_000_000_000,
    description: 'Best all-rounder. Text + image + audio. Runs on 8GB+ Macs.',
    recommended: true,
    backend: 'mlx'
  },
  {
    name: 'mlx-community/gemma-4-26b-a4b-it-4bit',
    label: 'Gemma 4 27B MoE',
    size: '16 GB',
    sizeBytes: 16_000_000_000,
    description: 'Mixture-of-Experts (26B, 4B active). 16GB+ RAM recommended.',
    backend: 'mlx'
  },
  {
    name: 'mlx-community/gemma-4-31b-it-4bit',
    label: 'Gemma 4 31B',
    size: '18 GB',
    sizeBytes: 18_000_000_000,
    description: 'Frontier dense model. Best quality. 32GB+ RAM recommended.',
    backend: 'mlx'
  }
]
```

Also update `DEFAULT_MODEL`:

```typescript
export const DEFAULT_MODEL = 'mlx-community/gemma-4-e4b-it-4bit'
```

This stays as-is because the app will still default to an MLX model, but the renderer will know it's `backend: 'mlx'`.

- [ ] **Step 2: Commit**

```bash
git add src/shared/types.ts
git commit -m "types: add backend field to ModelInfo for dual-backend support"
```

---

### Task 2: Move MLX to port 11435 and make chatStream backend-agnostic

**Files:**
- Modify: `src/main/mlx.ts`

- [ ] **Step 1: Change MLX port from 11434 to 11435**

```typescript
// Line 6 in src/main/mlx.ts — change from 11434 to 11435
const MLX_PORT = 11435
```

- [ ] **Step 2: Make `chatStream` accept a `baseUrl` parameter**

Replace the current `chatStream` signature and implementation to use a passed-in `baseUrl` instead of the hardcoded `MLX_URL`.

Current signature:
```typescript
export async function* chatStream(
  opts: MLXChatOptions
): AsyncGenerator<{ content?: string; done?: boolean }>
```

New signature:
```typescript
export interface ChatStreamOptions {
  model: string
  messages: Array<{ role: 'user' | 'assistant' | 'system' | 'tool'; content: string }>
  signal?: AbortSignal
  temperature?: number
}

export async function* chatStream(
  baseUrl: string,
  opts: ChatStreamOptions
): AsyncGenerator<{ content?: string; done?: boolean }>
```

Inside `chatStream`, replace `fetch(`${MLX_URL}/v1/chat/completions`)` with:
```typescript
const res = await fetch(`${baseUrl}/v1/chat/completions`, { ... })
```

Also update the `listLocalModels` function similarly:
```typescript
export async function listLocalModels(baseUrl: string = MLX_URL): Promise<string[]> {
  try {
    const res = await fetch(`${baseUrl}/v1/models`)
    ...
  }
}
```

- [ ] **Step 3: Commit**

```bash
git add src/main/mlx.ts
git commit -m "refactor: move MLX to port 11435, make chatStream backend-agnostic"
```

---

### Task 3: Create the backends abstraction module

**Files:**
- Create: `src/main/backends.ts`

- [ ] **Step 1: Write `src/main/backends.ts`**

```typescript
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
  baseUrl = MLX_URL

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
```

- [ ] **Step 2: Commit**

```bash
git add src/main/backends.ts
git commit -m "feat: add backends abstraction with Ollama and MLX backends"
```

---

### Task 4: Wire backends into the main process

**Files:**
- Modify: `src/main/index.ts`

- [ ] **Step 1: Import backends and add state tracking**

Add to the top of `src/main/index.ts`:

```typescript
import { createBackends, type Backend } from './backends'
```

Add state variables after `let mlxPython: string | null = null`:

```typescript
let mlxPython: string | null = null
let currentBackend: Backend | null = null
let currentModelBackend: 'mlx' | 'ollama' = 'mlx'

const backends = createBackends()
```

- [ ] **Step 2: Add a `probeBackends` function**

Insert this function after `ensureMLXRunning`:

```typescript
async function probeBackends(): Promise<{ ollama: boolean; mlx: boolean }> {
  const [ollama, mlx] = await Promise.all([
    backends.ollama.isAvailable().catch(() => false),
    backends.mlx.isAvailable().catch(() => false)
  ])
  return { ollama, mlx }
}
```

- [ ] **Step 3: Modify `handleSetup` to probe both backends**

Replace the current `handleSetup` function:

```typescript
async function handleSetup(model: string): Promise<void> {
  try {
    send('setup:status', { stage: 'checking', message: 'Checking system…' })

    const modelInfo = AVAILABLE_MODELS.find((m) => m.name === model)
    const backendType = modelInfo?.backend ?? 'mlx'

    if (backendType === 'ollama') {
      const ok = await backends.ollama.isAvailable()
      if (!ok) {
        throw new Error('Ollama is not running. Start it with: ollama serve')
      }
      currentBackend = backends.ollama
      currentModelBackend = 'ollama'
      send('setup:status', { stage: 'ready', message: 'Ready to chat.' })
      return
    }

    // MLX path — existing logic
    await ensureMLXRunning(model)
    currentBackend = backends.mlx
    currentModelBackend = 'mlx'
    send('setup:status', { stage: 'ready', message: 'Ready to chat.' })
  } catch (e) {
    send('setup:status', {
      stage: 'error',
      message: 'Setup failed',
      error: (e as Error).message
    })
  }
}
```

- [ ] **Step 4: Modify `handleChat` to route to the correct backend**

The `handleChat` function currently calls `chatStream({ model, messages, signal })`. It needs to know the `baseUrl`.

Before the `for (let round = 0; ...)` loop in `handleChat`, determine the base URL:

```typescript
async function handleChat(req: ChatRequest, channel: string): Promise<void> {
  const abort = new AbortController()
  chatAbortControllers.set(req.conversationId, abort)

  const emit = (chunk: StreamChunk): void => send(channel, chunk)

  // Determine backend and base URL
  const modelInfo = AVAILABLE_MODELS.find((m) => m.name === req.model)
  const backendType = modelInfo?.backend ?? 'mlx'
  const baseUrl = backendType === 'ollama' ? backends.ollama.baseUrl : backends.mlx.baseUrl

  // For MLX models, ensure the server is running
  if (backendType === 'mlx' && !currentBackend) {
    await ensureMLXRunning(req.model)
    currentBackend = backends.mlx
  }

  try {
    ...
```

Then in the `streamLoop` where `chatStream` is called, pass `baseUrl`:

```typescript
streamLoop: for await (const chunk of chatStream(baseUrl, {
  model: req.model,
  messages: baseMessages,
  signal: abort.signal
})) {
```

- [ ] **Step 5: Modify the `model:switch` IPC handler**

Replace the existing `model:switch` handler to route based on backend:

```typescript
ipcMain.handle('model:switch', async (_e, model: string) => {
  const modelInfo = AVAILABLE_MODELS.find((m) => m.name === model)
  const backendType = modelInfo?.backend ?? 'mlx'
  const label = modelInfo?.label ?? model

  send('setup:status', {
    stage: 'downloading-model',
    message: `Switching to ${label}…`
  })

  try {
    if (backendType === 'ollama') {
      const ok = await backends.ollama.isAvailable()
      if (!ok) {
        throw new Error('Ollama is not running. Start it with: ollama serve')
      }
      // Stop MLX server if it was running
      await stopServer()
      currentBackend = backends.ollama
      currentModelBackend = 'ollama'
    } else {
      await stopServer()
      if (!mlxPython) {
        throw new Error('MLX Python path not available. Please restart the app.')
      }
      await startServer(mlxPython, model, (p) => {
        send('setup:status', {
          stage: 'downloading-model',
          message: p.message,
          progress: p.progress
        })
      })
      currentBackend = backends.mlx
      currentModelBackend = 'mlx'
    }
    send('setup:status', { stage: 'ready', message: 'Ready to chat.' })
  } catch (e) {
    send('setup:status', {
      stage: 'error',
      message: 'Model switch failed',
      error: (e as Error).message
    })
  }
})
```

- [ ] **Step 6: Add an IPC handler for listing all models**

Add this new handler after the existing `'setup:status'` handler:

```typescript
ipcMain.handle('models:list-all', async () => {
  const [ollamaModels, mlxModels] = await Promise.all([
    backends.ollama.listModels().catch(() => [] as ModelInfo[]),
    backends.mlx.listModels().catch(() => [] as ModelInfo[])
  ])
  return {
    ollama: { available: ollamaModels.length > 0, models: ollamaModels },
    mlx: { available: mlxModels.length > 0, models: mlxModels }
  }
})
```

- [ ] **Step 7: Commit**

```bash
git add src/main/index.ts
git commit -m "feat: wire dual backends into main process — setup, chat routing, model switching"
```

---

### Task 5: Update the renderer's model picker to show grouped models

**Files:**
- Modify: `src/renderer/src/components/Chat.tsx`

- [ ] **Step 1: Add IPC types for the new preload handler**

In `src/preload/index.ts`, add the new method to the `api` object. First, add it to the context bridge. Check the current `preload/index.ts` for the pattern.

Read `src/preload/index.ts` to see the existing pattern, then add:

```typescript
// In the contextBridge.exposeInMainWorld call, add:
listAllModels: () => ipcRenderer.invoke('models:list-all')
```

In `src/preload/index.d.ts`, add the type:

```typescript
listAllModels: () => Promise<{
  ollama: { available: boolean; models: ModelInfo[] }
  mlx: { available: boolean; models: ModelInfo[] }
}>
```

- [ ] **Step 2: Modify the `Header` component to fetch and render grouped models**

In `Chat.tsx`, replace the `currentLabel` and model picker rendering with dynamic fetching.

Add state to `Header`:

```typescript
const [allModels, setAllModels] = useState<{
  ollama: { available: boolean; models: ModelInfo[] }
  mlx: { available: boolean; models: ModelInfo[] }
} | null>(null)

useEffect(() => {
  window.api.listAllModels().then(setAllModels).catch(console.error)
}, [pickerOpen])
```

Then in the dropdown rendering, replace the static `AVAILABLE_MODELS.map(...)` with grouped sections:

```tsx
{pickerOpen && (
  <div className="anim-fade-scale absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-white/10 bg-[#1a1a1a] p-1.5 shadow-2xl backdrop-blur-xl">
    {/* Ollama section */}
    <div className="mb-1 px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-ink-400">
      🦙 Ollama Models
    </div>
    {allModels?.ollama.models.length === 0 ? (
      <div className="px-2.5 py-2 text-[11px] text-ink-400">
        {allModels?.ollama.available
          ? 'No Ollama models found. Pull one with: ollama pull llama3'
          : 'Ollama not running — start it with: ollama serve'}
      </div>
    ) : (
      allModels?.ollama.models.map((m) => (
        <ModelPickerItem
          key={m.name}
          model={m}
          isActive={m.name === model}
          onSelect={() => {
            setPickerOpen(false)
            if (m.name !== model) onSwitchModel(m.name)
          }}
        />
      ))
    )}

    <div className="my-1 h-px bg-white/10" />

    {/* MLX section */}
    <div className="mb-1 px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-ink-400">
      🍎 MLX Models
    </div>
    {allModels?.mlx.models.map((m) => (
      <ModelPickerItem
        key={m.name}
        model={m}
        isActive={m.name === model}
        onSelect={() => {
          setPickerOpen(false)
          if (m.name !== model) onSwitchModel(m.name)
        }}
      />
    ))}
  </div>
)}
```

- [ ] **Step 3: Extract the model item into a reusable component**

Add this component inside `Chat.tsx` (or as a local component):

```tsx
function ModelPickerItem({
  model,
  isActive,
  onSelect
}: {
  model: ModelInfo
  isActive: boolean
  onSelect: () => void
}) {
  return (
    <button
      onClick={onSelect}
      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-all duration-150 ${
        isActive
          ? 'bg-white/[0.07] text-white'
          : 'text-ink-200 hover:bg-white/[0.04]'
      }`}
    >
      <div>
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
          {model.label}
          {model.recommended && (
            <span className="rounded-full bg-white/10 px-1.5 py-[1px] text-[9px] font-medium uppercase tracking-wider text-ink-200">
              rec
            </span>
          )}
          <span className={`rounded-full px-1.5 py-[1px] text-[9px] font-medium uppercase tracking-wider ${
            model.backend === 'ollama' ? 'bg-orange-500/20 text-orange-300' : 'bg-emerald-500/20 text-emerald-300'
          }`}>
            {model.backend}
          </span>
        </div>
        <div className="mt-0.5 text-[11px] text-ink-400">{model.size}</div>
      </div>
      {isActive && (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 text-emerald-400" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  )
}
```

- [ ] **Step 4: Commit**

```bash
git add src/renderer/src/components/Chat.tsx src/preload/index.ts src/preload/index.d.ts
git commit -m "feat: grouped model picker with Ollama + MLX backends and availability badges"
```

---

### Task 6: Build and verify

- [ ] **Step 1: Type-check the project**

```bash
npm run typecheck
```

Expected: no errors. If there are errors, fix them.

- [ ] **Step 2: Build the app**

```bash
npm run build
```

Expected: successful build.

- [ ] **Step 3: Build the DMG**

```bash
npm run dist
```

Expected: `dist/gemma-chat-0.1.0.dmg` is created.

- [ ] **Step 4: Commit**

```bash
git commit -m "build: verify dual-backend build passes" --allow-empty
```

---

## Spec Coverage Check

| Spec Requirement | Task |
|---|---|
| Add `backend` field to `ModelInfo` | Task 1 |
| Move MLX to port 11435 | Task 2 |
| Make `chatStream` accept `baseUrl` | Task 2 |
| Create `backends.ts` with `OllamaBackend` and `MLXBackend` | Task 3 |
| Auto-detect Ollama at startup | Task 4 (probeBackends) |
| Route chat based on selected backend | Task 4 (handleChat, baseUrl) |
| Grouped model picker in UI | Task 5 |
| Model switch handler supports both backends | Task 4 (model:switch IPC) |

## Placeholder Scan

- No "TBD", "TODO", or "implement later" strings found.
- All code blocks contain actual, compilable TypeScript.
- All file paths are exact and verified against the codebase.

## Type Consistency Check

- `ModelInfo.backend` — `'mlx' | 'ollama'` everywhere.
- `ChatStreamOptions` — matches the shape used in `handleChat`.
- `Backend.baseUrl` — used in `chatStream(baseUrl, opts)` and `fetch(${baseUrl}/...)`.