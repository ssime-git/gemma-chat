# Ollama + MLX Dual Backend — Design Spec

**Date:** 2026-05-02
**Branch:** `feature/ollama-backend`

## Problem

Gemma Chat currently supports only one backend: a local MLX-LM server running Gemma 4 models on Apple Silicon. Users who already run Ollama (with local or remote models) cannot use those models in the app. We want to add Ollama as a first-class backend alongside MLX, with auto-detection and a unified model picker.

## Goals

1. Keep both MLX and Ollama backends active
2. Auto-detect Ollama at `localhost:11434` on startup; fall back to MLX if unavailable
3. Show all available models (Ollama + MLX) in a single grouped dropdown
4. Make `chatStream` backend-agnostic so tool calling, workspace, and preview work unchanged
5. Move MLX to port `11435` to avoid collision with Ollama's default `11434`

## Non-Goals

- Remote Ollama instances (only `localhost:11434` for now)
- Replacing MLX or dropping local-first philosophy
- Changing the chat/build UI, tool protocol, or workspace system

## Architecture

### Backend Abstraction

A new `src/main/backends.ts` file introduces a unified interface:

```
interface Backend {
  type: 'mlx' | 'ollama'
  baseUrl: string
  isAvailable(): Promise<boolean>
  listModels(): Promise<ModelInfo[]>
}
```

- `OllamaBackend` probes `localhost:11434/api/tags` for model list
- `MLXBackend` probes `127.0.0.1:11435/v1/models` after server start

### Port Strategy

| Backend | Port | Why |
|---|---|---|
| Ollama | `11434` (default) | User already runs it |
| MLX | `11435` (new) | Avoid collision with Ollama |

On startup:
1. Probe Ollama at `11434` → if alive, mark available
2. MLX server only starts when an MLX model is selected

### Model Registry

`ModelInfo` gains a `backend: 'mlx' | 'ollama'` field.

**MLX models:** the 4 static Gemma models from `AVAILABLE_MODELS`. Always shown so users know they exist, even if not yet downloaded.

**Ollama models:** fetched live from `localhost:11434/api/tags`. Each tag maps to a `ModelInfo` with `backend: 'ollama'`.

The dropdown in `Chat.tsx` is grouped:
- "🦙 Ollama Models" — live from API
- "🍎 MLX Models" — static defaults

If a backend is unavailable, its group is greyed out with a note ("Ollama not running — start it with `ollama serve`").

### Setup Flow (Auto-detect)

On app start, both backends are probed in parallel:

| Ollama | MLX | Result |
|---|---|---|
| ✅ | ✅ | Ready immediately. User picks any model. |
| ✅ | ❌ | Ready for Ollama. MLX setup runs only if user picks an MLX model. |
| ❌ | ✅ | Ready for MLX. Ollama section hidden in picker. |
| ❌ | ❌ | Error: "No backend found. Install Ollama or Python 3.10–3.13." |

For Ollama models, setup is instant — no download/install screen.
For MLX, the existing flow (venv → mlx-lm → model weights) still applies.

### Chat Handler

When the user sends a message, the handler inspects the selected model's `backend`:
- **Ollama** → stream from `localhost:11434/v1/chat/completions`, skip all MLX lifecycle code
- **MLX** → start server on `11435` if not running, then stream from `127.0.0.1:11435`

The `chatStream` function in `mlx.ts` becomes `chatStream(baseUrl, opts)` — backend-agnostic. Everything else (tool calling, workspace, preview, live writes) is unchanged.

### UI Changes

Only the model picker in `Chat.tsx` Header changes:
- Grouped dropdown with backend sections
- Each item shows `label`, `size`, and a backend badge
- Backend badge color: green (available) / grey (unavailable)

No changes to Chat mode / Build mode toggle, composer, canvas, or message rendering.

## Data Flow

```
[App Start]
   ├── probe Ollama (11434) ──→ [OllamaBackend.available]
   └── probe MLX (11435) ─────→ [MLXBackend.available]
         └── if not, check Python → [setup flow]

[User selects model]
   ├── backend === 'ollama'
   │      └── chatStream('http://localhost:11434', opts)
   └── backend === 'mlx'
          ├── ensureMLXRunning() → startServer(11435)
          └── chatStream('http://127.0.0.1:11435', opts)

[chatStream]
   └── SSE to baseUrl/v1/chat/completions
        └── tokens → tool parser → workspace → preview
             (unchanged)
```

## Files Changed

| File | Action | Why |
|---|---|---|
| `src/main/backends.ts` | Create | Backend abstraction + OllamaBackend + MLXBackend |
| `src/main/mlx.ts` | Modify | Move port to 11435; make `chatStream` accept `baseUrl` |
| `src/main/index.ts` | Modify | Use backends abstraction for setup + chat routing |
| `src/shared/types.ts` | Modify | Add `backend` field to `ModelInfo` |
| `src/renderer/src/components/Chat.tsx` | Modify | Grouped model picker with backend badges |

## Error Handling

- **Ollama not running when selected**: show error toast, suggest `ollama serve`
- **MLX model not downloaded**: existing download progress UI
- **Both backends down**: show persistent error in Setup.tsx

## Testing

1. Start app with Ollama running → see Ollama models in picker
2. Start app without Ollama → see only MLX models
3. Switch between Ollama and MLX models mid-conversation → new conversation starts with new model
4. Chat stream works for both backends with identical tool behavior

## Open Questions

- Should we cache Ollama model list to avoid probing on every render? (No — the API is fast and we want live state)
- Should we support Ollama's `/api/generate` endpoint instead of OpenAI-compatible? (No — stick to `/v1/chat/completions` for SSE parity with MLX)
