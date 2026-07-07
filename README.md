# semantic doc.AI - Document-Based AI Assistant

A full-stack, RAG-powered document assistant built for hackathons. It features a custom **Local Semantic Database** (SQLite + NumPy), page-aware text parsing, dynamic suggested questions, a streaming conversational engine, and an interactive source explorer.

Conforming to a premium design system: **Deep Black Canvas (`#06060b`)**, **Electric Lime (`#C8FF00`)** branding accent, customized web typography (**Syne** and **Instrument Sans**), glassmorphic layouts, and responsive micro-animations on all elements.

---

## 🛠️ Technology Stack

- **Backend**: 
  - **FastAPI**: Performance-focused Python web framework.
  - **PyMuPDF (`fitz`)**: For page-aware high-fidelity text extraction from PDF documents.
  - **NumPy**: Standard vector library to calculate cosine similarities for semantic searches in real-time.
  - **SQLite**: Self-contained local relational database storing document indices, metadata, and chunk embeddings.
  - **Google Generative AI SDK**: Embedding generation (`models/text-embedding-004`) and text generation (`gemini-1.5-flash`).
- **Frontend**: 
  - **Vanilla HTML5, CSS3, & Modern JS**: Fast loading, zero-compilation, bespoke styling, and responsive layout.

---

## 🧠 How Chunking & Retrieval Works

### 1. File Upload & Text Extraction
When a user uploads a PDF or TXT file:
- File metadata is saved in the database.
- Text content is parsed page-by-page. For PDFs, `PyMuPDF` maps exact characters and indices to page numbers. For TXT files, page count defaults to 1.

### 2. Sentence-Aware Character Chunking
To preserve semantic continuity, the system splits extracted text using a **sliding window sentence chunker**:
- Target chunk size: **700 characters**.
- Overlap size: **150 characters**.
- Split logic is sentence-aware; it groups sentences until they reach the chunk limit rather than breaking arbitrarily mid-word. Long sentences exceeding limits are split sequentially.

### 3. Embeddings Generation & Semantic Database Storage
- For each text chunk, the backend makes a batch call to the Gemini Embeddings API (`models/text-embedding-004`), which generates a $768$-dimensional dense vector representing the chunk's semantic concept.
- The raw text chunk, file name, page number, and vector array (converted to binary float32 BLOB bytes) are stored in `semantic_db.sqlite`.

### 4. Semantic Search (Retrieval)
When a user submits a query:
- The backend embeds the query using `models/text-embedding-004`.
- It loads all chunk embeddings from `chunks` SQLite table for the selected documents.
- Using **NumPy**, it computes the **Cosine Similarity** score between the query embedding $q$ and all stored chunk embeddings $M_i$:
  $$\text{similarity}_i = \frac{M_i \cdot q}{\|M_i\| \|q\|}$$
- Chunks are ranked by score in descending order, and the top 6 chunks (highest similarity) are retrieved to build the prompt context.

### 5. Grounded Prompting & Citation Streaming
- The retrieved context chunks are combined and injected into a strict system prompt:
  - Answers must rely *only* on the provided document context.
  - Citations to files and pages must be embedded inline using `[Source X]`.
- The prompt is sent to `gemini-1.5-flash`, and the response is streamed chunk-by-chunk using a FastAPI `StreamingResponse`.
- The streaming payload concludes with `\n\n__SOURCES__:` followed by a serialized JSON list of source chunks. The frontend parses this to map inline citations to their exact source texts in the inspection panel.

---

## 🚀 Setup & Execution Instructions

### Prerequisites
- Python 3.9+ (Python 3.13 recommended)
- A web browser

### 1. Set Up Environment
Create a `.env` file in the root directory based on `.env.template`:
```bash
cp .env.template .env
```
Open `.env` and fill in your Gemini API key:
```env
GEMINI_API_KEY=AIzaSy...
```
*(Note: If you do not provide an API key in `.env`, you can also input it securely in the Web UI settings panel, where it is kept in temporary memory (`sessionStorage`) and not saved to disk).*

### 2. Launch Server
Run the FastAPI application locally using Uvicorn:
```bash
python3 -m uvicorn main:app --port 8000 --host 127.0.0.1
```
The server will boot and serve the static client files.

### 3. Access Assistant
Open your web browser and navigate to:
```
http://127.0.0.1:8000/
```

---

## 💎 Advanced Presentation Features

1. **Auto-Generated Suggested Questions**: Once a document is parsed, Gemini generates 3 quick questions. These appear as suggestion chips when selecting files, letting judges test the assistant instantly.
2. **Context Selection (Workspace Toggles)**: Toggle specific files on/off in the sidebar to dynamically change the semantic database search context.
3. **Interactive Citation Inspector**: Clicking inline citations inside the chat bubble slides open a details panel showing the exact passage, document name, page number, and similarity score.
4. **Real-time Pipeline Tracker**: Tracks parsing, embedding generation, question suggestions, and database commits in real-time.
