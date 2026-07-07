# ◆ Semantic DOC.AI — Document-Based AI Assistant

A full-stack, RAG-powered document assistant built with a custom **Local Semantic Database** (SQLite + NumPy), page-aware text parsing, dynamic suggested questions, a streaming conversational engine, and an interactive source explorer.

Built with a premium design system: **Deep Black Canvas (`#06060b`)**, **Electric Lime (`#C8FF00`)** accent, **Syne** & **Instrument Sans** typography, glassmorphic layouts, and micro-animations.

---

## 📸 Screenshot

![Semantic DOC.AI Interface](screenshot.png)

---

## 🎬 Demo Video

https://github.com/Alphabeast1707/Semantic-RAG/raw/main/compressed_demo.mp4

---

## 🛠️ Technology Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| **Backend** | FastAPI | High-performance async Python web framework |
| **PDF Parser** | PyMuPDF (`fitz`) | Page-aware text extraction from PDFs |
| **Vector Math** | NumPy | Cosine similarity for semantic search |
| **Database** | SQLite | Local storage for documents, chunks & embeddings |
| **Embeddings** | Gemini (`gemini-embedding-001`) | 768-dim dense vector generation |
| **Chat LLM** | Groq (`llama-3.1-8b-instant`) or Gemini (`gemini-flash-latest`) | Streaming grounded answers |
| **Frontend** | Vanilla HTML5, CSS3, JS | Zero-dependency, premium UI |

---

## 🧠 How Chunking & Retrieval Works

### 1. File Upload & Text Extraction
- PDF files are parsed **page-by-page** using PyMuPDF, mapping text to exact page numbers.
- TXT files are treated as a single page.

### 2. Sentence-Aware Sliding Window Chunking
- **Window size**: 700 characters | **Overlap**: 150 characters
- Splits at sentence boundaries (not mid-word) to preserve semantic coherence.

### 3. Embedding Generation & Storage
- Each chunk is embedded via **Gemini `gemini-embedding-001`** into a 768-dimensional dense vector.
- Raw text, file metadata, page number, and binary float32 embedding BLOBs are stored in `semantic_db.sqlite`.

### 4. Semantic Search (Retrieval)
When a user submits a query:
- The query is embedded using the same model.
- **Cosine similarity** is computed against all stored chunk vectors:
  
  $$\text{similarity}_i = \frac{M_i \cdot q}{\|M_i\| \|q\|}$$

- Top 6 chunks (highest similarity) are retrieved as context.

### 5. Grounded Prompting & Citation Streaming
- Context chunks are injected into a strict system prompt requiring **document-only** answers with inline `[Source X]` citations.
- Response streams chunk-by-chunk via FastAPI `StreamingResponse`.
- A `__SOURCES__` JSON delimiter trails the stream, enabling the frontend to map citations to exact source passages.

---

## 🚀 Setup & Run

### Prerequisites
- Python 3.9+ (3.13 recommended)
- A Groq API key (free) and/or Google Gemini API key

### 1. Clone & Configure
```bash
git clone https://github.com/Alphabeast1707/Semantic-RAG.git
cd Semantic-RAG
cp .env.template .env
```

Edit `.env` and add your keys:
```env
GEMINI_API_KEY=AIzaSy...       # Required for embeddings
GROQ_API_KEY=gsk_...           # Free & fast chat completions
```

### 2. Install Dependencies
```bash
pip install fastapi uvicorn python-dotenv pymupdf numpy google-generativeai groq
```

### 3. Launch Server
```bash
python3 -m uvicorn main:app --port 8000 --host 127.0.0.1
```

### 4. Open Browser
```
http://127.0.0.1:8000/
```

> **Tip**: You can also configure API keys directly in the browser UI via the ⚙ Settings gear — keys are stored in `sessionStorage` (never written to disk).

---

## 💎 Key Features

| Feature | Description |
|---------|-------------|
| **Multi-Provider Support** | Toggle between Groq (free, ultra-fast) and Google Gemini |
| **Auto-Generated Questions** | LLM suggests 3 contextual questions after document upload |
| **Context Workspace** | Toggle specific files on/off to control the search scope |
| **Clickable Citation Inspector** | Click `[1]` badges to inspect exact source passages, pages & similarity scores |
| **Real-time Pipeline Tracker** | Live progress for parsing → chunking → embedding → storing |
| **Streaming Chat** | Responses stream chunk-by-chunk for instant feedback |

---

## 🔒 Security

- File uploads restricted to **PDF/TXT**, max **10MB**
- Filenames sanitized via `os.path.basename` to prevent path traversal
- All browser text rendered via `textContent` / `escapeHtml()` to block XSS
- API keys stored in `sessionStorage` (tab-only, never persisted to disk)
- Server binds to `127.0.0.1` only (localhost)
