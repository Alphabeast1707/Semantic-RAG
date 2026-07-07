import os
import re
import sys
import json
import sqlite3
import logging
import secrets
from datetime import datetime
from pathlib import Path
from typing import List, Optional, Dict, Any

import numpy as np
import fitz  # PyMuPDF
import google.generativeai as genai
from dotenv import load_dotenv

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Header, Response
from fastapi.responses import StreamingResponse, JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# Load environment variables
load_dotenv()

# Setup logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)]
)
logger = logging.getLogger("assistant_backend")

# Initialize FastAPI
app = FastAPI(
    title="Document-Based AI Assistant",
    description="RAG Assistant with Local Semantic Database (SQLite + NumPy) and Gemini API",
    version="1.0.0"
)

# Enable CORS for local testing
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Constants
DB_FILE = "semantic_db.sqlite"
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10MB
STATIC_DIR = Path("static")

# Initialize SQLite database
def init_db():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    # Documents table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS documents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE,
            file_size INTEGER,
            page_count INTEGER,
            suggested_questions TEXT,
            uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    # Chunks table with embeddings
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_name TEXT,
            page_number INTEGER,
            chunk_index INTEGER,
            text TEXT,
            embedding BLOB,
            FOREIGN KEY (document_name) REFERENCES documents (name) ON DELETE CASCADE
        )
    """)
    conn.commit()
    conn.close()
    logger.info("Semantic Database (SQLite) initialized successfully.")

init_db()

# Serialization helpers for NumPy arrays
def serialize_embedding(embedding: List[float]) -> bytes:
    return np.array(embedding, dtype=np.float32).tobytes()

def deserialize_embedding(blob: bytes) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.float32)

# Text chunking logic
def chunk_text(text: str, chunk_size: int = 700, overlap: int = 150) -> List[str]:
    """
    Recursively splits text into sentence-aware overlapping chunks.
    """
    if not text.strip():
        return []
    
    # Split text into sentences using simple regex
    raw_sentences = re.split(r'(?<=[.!?])\s+', text)
    chunks = []
    current_chunk = []
    current_len = 0
    
    for sentence in raw_sentences:
        sentence = sentence.strip()
        if not sentence:
            continue
        
        sent_len = len(sentence)
        
        # If sentence is extremely long, break it up by characters
        if sent_len > chunk_size:
            if current_chunk:
                chunks.append(" ".join(current_chunk))
                current_chunk = []
                current_len = 0
            
            # Slice long sentence
            start = 0
            while start < sent_len:
                chunks.append(sentence[start:start + chunk_size])
                start += chunk_size - overlap
            continue
        
        # Add to current chunk if fits
        if current_len + sent_len > chunk_size and current_chunk:
            chunks.append(" ".join(current_chunk))
            
            # Slide back to implement overlap
            overlap_chunk = []
            overlap_len = 0
            for prev_sent in reversed(current_chunk):
                if overlap_len + len(prev_sent) <= overlap:
                    overlap_chunk.insert(0, prev_sent)
                    overlap_len += len(prev_sent) + 1
                else:
                    break
            current_chunk = overlap_chunk
            current_len = overlap_len
            
        current_chunk.append(sentence)
        current_len += sent_len + 1
        
    if current_chunk:
        chunks.append(" ".join(current_chunk))
        
    return chunks

# Helper to retrieve provider and API key
def get_provider_credentials(
    x_provider: Optional[str] = Header(None),
    x_api_key: Optional[str] = Header(None)
) -> tuple[str, str]:
    provider = x_provider.strip().lower() if x_provider else None
    api_key = x_api_key.strip() if x_api_key else None
    
    if not provider or not api_key:
        groq_env = os.environ.get("GROQ_API_KEY")
        gemini_env = os.environ.get("GEMINI_API_KEY")
        if groq_env and groq_env.strip():
            provider = "groq"
            api_key = groq_env.strip()
        elif gemini_env and gemini_env.strip():
            provider = "gemini"
            api_key = gemini_env.strip()
            
    if not provider or not api_key:
        raise HTTPException(
            status_code=401,
            detail="API Key missing. Please select a provider and configure its key in the settings panel or the .env file."
        )
        
    if provider not in ("groq", "gemini"):
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported provider: {provider}. Only 'groq' and 'gemini' are supported."
        )
        
    return provider, api_key

# Unified API Wrapper functions
def generate_embeddings_batch(texts: List[str], provider: str, api_key: str) -> List[List[float]]:
    """
    Generates text embeddings in batches.
    Since Groq does not support embeddings, we always use Gemini (models/gemini-embedding-001) for vectors.
    """
    gemini_key = None
    if api_key and (api_key.startswith("AIzaSy") or api_key.startswith("AQ.")):
        gemini_key = api_key
    else:
        gemini_key = os.environ.get("GEMINI_API_KEY")
        
    if not gemini_key or not gemini_key.strip():
        raise RuntimeError("Embedding generation requires a Google Gemini API Key. Please make sure GEMINI_API_KEY is configured in your environment or Settings panel.")
        
    genai.configure(api_key=gemini_key.strip(), transport='rest')
    try:
        response = genai.embed_content(
            model="models/gemini-embedding-001",
            content=texts,
            task_type="retrieval_document"
        )
        return response['embedding']
    except Exception as e:
        logger.error(f"Failed to generate Gemini embeddings: {e}")
        raise RuntimeError(f"Embedding generation failed: {str(e)}")

def generate_suggested_questions(text_sample: str, provider: str, api_key: str) -> List[str]:
    """
    Generates 3 suggested questions based on the document summary.
    """
    prompt = f"""
Analyze the following document excerpt and generate exactly 3 interesting, specific questions that a user can ask about this document. 
Return ONLY a valid JSON array of strings containing the questions, with no markdown formatting, code blocks, or additional commentary.

Document Excerpt:
{text_sample[:4000]}
"""
    text = ""
    if provider == "groq":
        from groq import Groq
        try:
            client = Groq(api_key=api_key)
            response = client.chat.completions.create(
                model="llama-3.1-8b-instant",
                messages=[{"role": "user", "content": prompt}],
                temperature=0.2
            )
            text = response.choices[0].message.content.strip()
        except Exception as e:
            logger.error(f"Failed to generate suggested questions with Groq: {e}")
    else:
        genai.configure(api_key=api_key, transport='rest')
        try:
            model = genai.GenerativeModel('gemini-flash-latest')
            response = model.generate_content(prompt)
            text = response.text.strip()
        except Exception as e:
            logger.error(f"Failed to generate suggested questions with Gemini: {e}")
            
    if text:
        try:
            if text.startswith("```"):
                lines = text.split("\n")
                if lines[0].startswith("```json") or lines[0].startswith("```"):
                    lines = lines[1:]
                if lines[-1].startswith("```"):
                    lines = lines[:-1]
                text = "\n".join(lines).strip()
                
            questions = json.loads(text)
            if isinstance(questions, list) and len(questions) >= 3:
                return [q.strip() for q in questions[:3]]
        except Exception as e:
            logger.error(f"Error parsing suggestions JSON: {e}")
            
    return [
        "What are the key takeaways from this document?",
        "Can you summarize the main contents?",
        "What is the core problem addressed here?"
    ]

# Cosine similarity calculations
def perform_semantic_search(query: str, active_docs: List[str], provider: str, api_key: str, top_k: int = 5) -> List[Dict[str, Any]]:
    """
    Runs semantic similarity query across the database.
    """
    # 1. Embed the search query
    gemini_key = None
    if api_key and (api_key.startswith("AIzaSy") or api_key.startswith("AQ.")):
        gemini_key = api_key
    else:
        gemini_key = os.environ.get("GEMINI_API_KEY")
        
    if not gemini_key or not gemini_key.strip():
        raise HTTPException(
            status_code=400,
            detail="Embedding generation requires a Google Gemini API Key. Please configure GEMINI_API_KEY in your environment or Settings panel."
        )
        
    genai.configure(api_key=gemini_key.strip(), transport='rest')
    try:
        query_emb_res = genai.embed_content(
            model="models/gemini-embedding-001",
            content=query,
            task_type="retrieval_query"
        )
        query_emb = np.array(query_emb_res['embedding'], dtype=np.float32)
    except Exception as e:
        logger.error(f"Failed to embed search query with Gemini: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to embed search query: {str(e)}")
        
    # 2. Fetch chunk embeddings from SQLite
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    
    if active_docs:
        placeholders = ",".join("?" for _ in active_docs)
        cursor.execute(f"""
            SELECT document_name, page_number, chunk_index, text, embedding 
            FROM chunks 
            WHERE document_name IN ({placeholders})
        """, active_docs)
    else:
        cursor.execute("""
            SELECT document_name, page_number, chunk_index, text, embedding 
            FROM chunks
        """)
        
    rows = cursor.fetchall()
    conn.close()
    
    if not rows:
        return []
        
    # 3. Calculate cosine similarity
    matches = []
    norm_query = np.linalg.norm(query_emb)
    
    for doc_name, page_num, chunk_idx, text, emb_blob in rows:
        emb_arr = deserialize_embedding(emb_blob)
        dot_product = np.dot(emb_arr, query_emb)
        norm_emb = np.linalg.norm(emb_arr)
        
        if norm_emb > 0 and norm_query > 0:
            score = float(dot_product / (norm_emb * norm_query))
        else:
            score = 0.0
            
        matches.append({
            "document_name": doc_name,
            "page_number": page_num,
            "chunk_index": chunk_idx,
            "text": text,
            "score": score
        })
        
    # Sort and return top K
    matches.sort(key=lambda x: x["score"], reverse=True)
    return matches[:top_k]


# API ENDPOINTS

@app.get("/api/config")
async def get_config():
    """
    Returns API status information.
    """
    has_gemini = bool(os.environ.get("GEMINI_API_KEY"))
    has_groq = bool(os.environ.get("GROQ_API_KEY"))
    default_provider = "groq" if has_groq else ("gemini" if has_gemini else "groq")
    return {
        "has_gemini_key": has_gemini,
        "has_groq_key": has_groq,
        "default_provider": default_provider
    }

@app.get("/api/documents")
async def get_documents():
    """
    Lists all processed documents.
    """
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, name, file_size, page_count, suggested_questions, uploaded_at 
        FROM documents 
        ORDER BY uploaded_at DESC
    """)
    rows = cursor.fetchall()
    conn.close()
    
    docs = []
    for row in rows:
        # Parse suggested questions JSON string
        try:
            questions = json.loads(row[4]) if row[4] else []
        except:
            questions = []
            
        docs.append({
            "id": row[0],
            "name": row[1],
            "file_size": row[2],
            "page_count": row[3],
            "suggested_questions": questions,
            "uploaded_at": row[5]
        })
        
    return docs

@app.delete("/api/documents/{doc_name}")
async def delete_document(doc_name: str):
    """
    Deletes a document and its associated chunks from the database.
    """
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    
    # Check if exists
    cursor.execute("SELECT id FROM documents WHERE name = ?", (doc_name,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Document not found")
        
    cursor.execute("DELETE FROM documents WHERE name = ?", (doc_name,))
    cursor.execute("DELETE FROM chunks WHERE document_name = ?", (doc_name,))
    conn.commit()
    conn.close()
    
    logger.info(f"Deleted document '{doc_name}' from the database.")
    return {"message": f"Document '{doc_name}' deleted successfully"}

@app.post("/api/upload")
async def upload_document(
    file: UploadFile = File(...),
    x_provider: Optional[str] = Header(None),
    x_api_key: Optional[str] = Header(None)
):
    """
    Uploads a file, chunks it, embeds it, and stores it in the SQLite DB.
    Streams execution logs back in real-time.
    """
    provider, api_key = get_provider_credentials(x_provider, x_api_key)
    
    # 1. Validation checks
    filename = os.path.basename(file.filename)
    if not (filename.endswith(".pdf") or filename.endswith(".txt")):
        raise HTTPException(status_code=400, detail="Only PDF and TXT files are allowed.")
        
    # Read file content
    contents = await file.read()
    file_size = len(contents)
    if file_size > MAX_FILE_SIZE:
        raise HTTPException(status_code=400, detail="File size exceeds maximum limit of 10MB.")

    def upload_progress_generator():
        try:
            yield json.dumps({"status": "processing", "message": "[1/4] Reading file..."}) + "\n"
            
            # Temporary save location to read PDF
            temp_path = Path(f"temp_{secrets.token_hex(8)}_{filename}")
            with open(temp_path, "wb") as f:
                f.write(contents)
                
            text_by_page = []
            page_count = 0
            
            if filename.endswith(".pdf"):
                yield json.dumps({"status": "processing", "message": "[1/4] Parsing PDF pages..."}) + "\n"
                doc = fitz.open(temp_path)
                page_count = len(doc)
                for page_num in range(page_count):
                    page = doc.load_page(page_num)
                    page_text = page.get_text("text")
                    text_by_page.append((page_num + 1, page_text))
                doc.close()
            else:
                # Standard text file
                yield json.dumps({"status": "processing", "message": "[1/4] Parsing text file..."}) + "\n"
                page_count = 1
                text_by_page.append((1, contents.decode("utf-8", errors="ignore")))
                
            # Clean up temp file
            if temp_path.exists():
                os.remove(temp_path)
                
            # 2. Chunking
            yield json.dumps({"status": "processing", "message": "[2/4] Chunking document text..."}) + "\n"
            all_chunks = []
            for page_num, text in text_by_page:
                chunks = chunk_text(text)
                for idx, chunk in enumerate(chunks):
                    all_chunks.append({
                        "page_number": page_num,
                        "chunk_index": idx,
                        "text": chunk
                    })
                    
            if not all_chunks:
                yield json.dumps({"status": "error", "message": "No extractable text found in document."}) + "\n"
                return
                
            yield json.dumps({"status": "processing", "message": f"[3/4] Generating vector embeddings for {len(all_chunks)} chunks..."}) + "\n"
            
            # 3. Embedding generation (batched in 30 chunks to respect Gemini API limits)
            batch_size = 30
            embeddings = []
            for i in range(0, len(all_chunks), batch_size):
                batch_chunks = all_chunks[i:i+batch_size]
                batch_texts = [c["text"] for c in batch_chunks]
                
                # Get embeddings for batch
                batch_embeddings = generate_embeddings_batch(batch_texts, provider, api_key)
                embeddings.extend(batch_embeddings)
                
            # 4. Generate suggested questions based on the first page/first 4000 characters
            yield json.dumps({"status": "processing", "message": "[4/4] Auto-generating sample questions..."}) + "\n"
            combined_sample = " ".join([c["text"] for c in all_chunks[:10]])
            suggestions = generate_suggested_questions(combined_sample, provider, api_key)
            
            # 5. Store in SQLite
            yield json.dumps({"status": "processing", "message": "Saving vectors and metadata to Semantic Database..."}) + "\n"
            
            conn = sqlite3.connect(DB_FILE)
            cursor = conn.cursor()
            
            # Insert document (overwrite if file with same name exists)
            cursor.execute("DELETE FROM documents WHERE name = ?", (filename,))
            cursor.execute("DELETE FROM chunks WHERE document_name = ?", (filename,))
            
            cursor.execute("""
                INSERT INTO documents (name, file_size, page_count, suggested_questions) 
                VALUES (?, ?, ?, ?)
            """, (filename, file_size, page_count, json.dumps(suggestions)))
            
            # Insert chunks
            for idx, chunk in enumerate(all_chunks):
                serialized_emb = serialize_embedding(embeddings[idx])
                cursor.execute("""
                    INSERT INTO chunks (document_name, page_number, chunk_index, text, embedding) 
                    VALUES (?, ?, ?, ?, ?)
                """, (filename, chunk["page_number"], chunk["chunk_index"], chunk["text"], serialized_emb))
                
            conn.commit()
            conn.close()
            
            yield json.dumps({
                "status": "success", 
                "message": "File processed successfully!",
                "data": {
                    "name": filename,
                    "file_size": file_size,
                    "page_count": page_count,
                    "suggested_questions": suggestions
                }
            }) + "\n"
            
        except Exception as e:
            logger.error(f"Error in upload processing: {e}")
            yield json.dumps({"status": "error", "message": f"Processing failed: {str(e)}"}) + "\n"

    return StreamingResponse(upload_progress_generator(), media_type="text/event-stream")

class ChatRequest(BaseModel):
    query: str
    documents: List[str] = Field(default_factory=list)

@app.post("/api/chat")
async def chat_query(
    request: ChatRequest,
    x_provider: Optional[str] = Header(None),
    x_api_key: Optional[str] = Header(None)
):
    """
    RAG chat endpoint. Searches the local semantic database for relevant context,
    runs reasoning via Gemini or Groq, and streams the answer with a trailing citations packet.
    """
    provider, api_key = get_provider_credentials(x_provider, x_api_key)
    
    # 1. Semantic Search
    context_chunks = perform_semantic_search(
        query=request.query,
        active_docs=request.documents,
        provider=provider,
        api_key=api_key,
        top_k=6
    )
    
    if not context_chunks:
        # Fallback if DB is empty
        def empty_stream():
            yield "No documents are currently uploaded or selected in your workspace. Please upload a PDF or TXT document first to start chatting."
            yield "\n\n__SOURCES__:[]"
        return StreamingResponse(empty_stream(), media_type="text/plain")

    # 2. Build system context
    context_str = ""
    for idx, c in enumerate(context_chunks):
        # We index the sources and inject them as markers
        context_str += f"[Source {idx+1}] - File: {c['document_name']}, Page: {c['page_number']}\nContent: {c['text']}\n\n"
        
    system_prompt = f"""
You are an advanced AI Assistant grounded in the context provided.
Answer the user's question clearly, professionally, and accurately using ONLY the provided document context.

### Grounding Rules:
- Answer the user's question using only the context chunks listed below.
- For every fact or claim you cite, you MUST append a clickable inline citation referring to the source index: `[Source X]` (e.g. "The company's revenue grew by 15% in Q3 [Source 1]").
- Do not make up citations. If multiple sources support a claim, list them like `[Source 1, Source 3]`.
- If the answer cannot be found in the provided sources, state clearly: "I cannot find the answer to this question in the selected documents." Do not attempt to use external knowledge.

### Document Context:
{context_str}
"""

    # 3. Streaming Response Generator
    def chat_response_generator():
        try:
            if provider == "groq":
                from groq import Groq
                client = Groq(api_key=api_key)
                response = client.chat.completions.create(
                    model="llama-3.1-8b-instant",
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": f"User Question: {request.query}"}
                    ],
                    stream=True
                )
                for chunk in response:
                    content = chunk.choices[0].delta.content
                    if content:
                        yield content
            else:
                genai.configure(api_key=api_key, transport='rest')
                model = genai.GenerativeModel('gemini-flash-latest')
                
                # Initiate streaming response from model
                response = model.generate_content(
                    contents=[system_prompt, f"User Question: {request.query}"],
                    stream=True
                )
                
                for chunk in response:
                    if chunk.text:
                        yield chunk.text
                        
        except Exception as e:
            logger.error(f"Error streaming chat completion: {e}")
            yield f"\n\n[Error generating response: {str(e)}]"
            
        # 4. Yield citation data metadata delimiter
        sources_meta = []
        for idx, c in enumerate(context_chunks):
            sources_meta.append({
                "source_index": idx + 1,
                "document_name": c["document_name"],
                "page_number": c["page_number"],
                "text": c["text"],
                "score": round(c["score"], 4)
            })
            
        yield f"\n\n__SOURCES__:{json.dumps(sources_meta)}"

    return StreamingResponse(chat_response_generator(), media_type="text/plain")

# Mount Static Files (served from /static folder)
if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
else:
    # If static dir doesn't exist, log warning
    logger.warning("Static files directory '/static' not found. Be sure to create it to load the frontend UI.")
