/*
   =========================================
   SEMANTIC DOC.AI - FRONTEND ENGINE
   =========================================
*/

document.addEventListener("DOMContentLoaded", () => {
    // State Variables
    let hasGeminiKey = false;
    let hasGroqKey = false;
    let activeProvider = sessionStorage.getItem("provider") || "groq";
    let localApiKey = sessionStorage.getItem(`api_key_${activeProvider}`) || "";
    let uploadedDocuments = [];
    let selectedDocuments = [];
    let activeCitationsMap = {}; // Maps messageId -> citations list
    let messageCounter = 0;

    // DOM Elements
    const apiStatusBadge = document.getElementById("api-status-badge");
    const btnSettings = document.getElementById("btn-settings");
    const settingsOverlay = document.getElementById("settings-overlay");
    const btnCloseSettings = document.getElementById("btn-close-settings");
    const btnSaveKey = document.getElementById("btn-save-key");
    const btnClearKey = document.getElementById("btn-clear-key");
    const providerSelect = document.getElementById("provider-select");
    const apiKeyInput = document.getElementById("api-key-input");
    const lblApiKey = document.getElementById("lbl-api-key");
    const btnToggleKeyVisibility = document.getElementById("btn-toggle-key-visibility");
    const warningSetupKey = document.getElementById("warning-setup-key");

    const dropZone = document.getElementById("drop-zone");
    const fileInput = document.getElementById("file-input");
    const uploadProgress = document.getElementById("upload-progress");
    const progressFill = document.getElementById("progress-fill");
    const progressStatus = document.getElementById("progress-status");
    const docList = document.getElementById("doc-list");
    const docsCount = document.getElementById("docs-count");
    const btnSelectAll = document.getElementById("btn-select-all");

    const chatHistory = document.getElementById("chat-history");
    const chatForm = document.getElementById("chat-form");
    const chatInput = document.getElementById("chat-input");
    const btnSend = document.getElementById("btn-send");
    const welcomeScreen = document.getElementById("welcome-screen");
    const welcomeSuggestions = document.getElementById("welcome-suggestions");
    const suggestionChips = document.getElementById("suggestion-chips");

    const citationDrawer = document.getElementById("citation-drawer");
    const btnCloseDrawer = document.getElementById("btn-close-drawer");
    const citationContent = document.getElementById("citation-content");

    // Initialize Page
    if (providerSelect) {
        providerSelect.value = activeProvider;
    }
    updateProviderUI();
    checkBackendConfig();
    loadDocuments();

    // Auto-resize textarea input
    chatInput.addEventListener("input", () => {
        chatInput.style.height = "auto";
        chatInput.style.height = (chatInput.scrollHeight) + "px";
        btnSend.disabled = !chatInput.value.trim();
    });

    // Event Listeners: Settings Modal
    btnSettings.addEventListener("click", () => {
        providerSelect.value = activeProvider;
        updateProviderUI(activeProvider);
        apiKeyInput.value = localApiKey;
        settingsOverlay.classList.add("open");
    });
    btnCloseSettings.addEventListener("click", () => {
        settingsOverlay.classList.remove("open");
    });
    
    providerSelect.addEventListener("change", () => {
        const selectedProv = providerSelect.value;
        const tempKey = sessionStorage.getItem(`api_key_${selectedProv}`) || "";
        apiKeyInput.value = tempKey;
        updateProviderUI(selectedProv);
    });

    btnToggleKeyVisibility.addEventListener("click", () => {
        const isPassword = apiKeyInput.type === "password";
        apiKeyInput.type = isPassword ? "text" : "password";
        btnToggleKeyVisibility.textContent = isPassword ? "Hide" : "Show";
    });
    btnSaveKey.addEventListener("click", () => {
        activeProvider = providerSelect.value;
        const val = apiKeyInput.value.trim();
        sessionStorage.setItem("provider", activeProvider);
        if (val) {
            sessionStorage.setItem(`api_key_${activeProvider}`, val);
            localApiKey = val;
        } else {
            sessionStorage.removeItem(`api_key_${activeProvider}`);
            localApiKey = "";
        }
        checkBackendConfig();
        settingsOverlay.classList.remove("open");
    });
    btnClearKey.addEventListener("click", () => {
        const selectedProv = providerSelect.value;
        sessionStorage.removeItem(`api_key_${selectedProv}`);
        if (selectedProv === activeProvider) {
            localApiKey = "";
        }
        apiKeyInput.value = "";
        checkBackendConfig();
        settingsOverlay.classList.remove("open");
    });

    // Close modal on clicking overlay background
    settingsOverlay.addEventListener("click", (e) => {
        if (e.target === settingsOverlay) {
            settingsOverlay.classList.remove("open");
        }
    });

    // Event Listeners: Citation Drawer
    btnCloseDrawer.addEventListener("click", () => {
        citationDrawer.classList.remove("open");
    });

    // Update settings modal labels dynamically
    function updateProviderUI(provider = activeProvider) {
        if (!lblApiKey || !apiKeyInput) return;
        if (provider === "groq") {
            lblApiKey.textContent = "Groq API Key";
            apiKeyInput.placeholder = "gsk_...";
        } else {
            lblApiKey.textContent = "Gemini API Key";
            apiKeyInput.placeholder = "AIzaSy...";
        }
    }

    // API Configurations Verification
    async function checkBackendConfig() {
        try {
            const res = await fetch("/api/config");
            const data = await res.json();
            hasGeminiKey = data.has_gemini_key;
            hasGroqKey = data.has_groq_key;
            
            if (!sessionStorage.getItem("provider")) {
                activeProvider = data.default_provider;
                providerSelect.value = activeProvider;
                updateProviderUI();
                localApiKey = sessionStorage.getItem(`api_key_${activeProvider}`) || "";
            }
            
            const hasEnvActive = (activeProvider === "groq" && hasGroqKey) || (activeProvider === "gemini" && hasGeminiKey);
            
            if (hasEnvActive) {
                updateApiStatus(true, `${activeProvider.toUpperCase()} Server Active`);
            } else if (localApiKey) {
                updateApiStatus(true, `${activeProvider.toUpperCase()} Tab Key Active`);
            } else {
                updateApiStatus(false, `${activeProvider.toUpperCase()} Key Required`);
            }
        } catch (err) {
            console.error("Error verifying backend API status:", err);
            updateApiStatus(false, "Server Offline");
        }
    }

    function updateApiStatus(active, message) {
        if (active) {
            apiStatusBadge.className = "badge badge-success";
            apiStatusBadge.querySelector(".badge-label").textContent = message;
            warningSetupKey.style.display = "none";
            btnSend.disabled = !chatInput.value.trim();
        } else {
            apiStatusBadge.className = "badge badge-warning";
            apiStatusBadge.querySelector(".badge-label").textContent = message;
            warningSetupKey.style.display = "flex";
            btnSend.disabled = true;
        }
    }

    // Get active provider & key credentials tuple
    function getActiveCredentials() {
        return {
            provider: activeProvider,
            apiKey: localApiKey || ""
        };
    }

    // Load & Render Documents List
    async function loadDocuments() {
        try {
            const res = await fetch("/api/documents");
            uploadedDocuments = await res.json();
            renderDocumentList();
            renderSuggestedQuestions();
        } catch (err) {
            console.error("Failed to load documents:", err);
        }
    }

    function renderDocumentList() {
        docList.innerHTML = "";
        docsCount.textContent = `${uploadedDocuments.length} files`;
        
        if (uploadedDocuments.length === 0) {
            const empty = document.createElement("div");
            empty.className = "list-empty-state";
            empty.textContent = "No documents in context. Drag a PDF or TXT above.";
            docList.appendChild(empty);
            return;
        }

        uploadedDocuments.forEach(doc => {
            const item = document.createElement("div");
            item.className = "doc-item";
            
            const isChecked = selectedDocuments.includes(doc.name);
            if (isChecked) {
                item.classList.add("active");
            }

            // Create structures securely to prevent XSS (textContent)
            const info = document.createElement("div");
            info.className = "doc-info";

            const label = document.createElement("label");
            label.className = "checkbox-container";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = isChecked;
            checkbox.addEventListener("change", () => {
                toggleDocumentSelection(doc.name, checkbox.checked);
            });

            const checkmark = document.createElement("span");
            checkmark.className = "checkmark";

            label.appendChild(checkbox);
            label.appendChild(checkmark);

            const details = document.createElement("div");
            details.className = "doc-details";

            const name = document.createElement("div");
            name.className = "doc-name";
            name.title = doc.name;
            name.textContent = doc.name;

            const meta = document.createElement("div");
            meta.className = "doc-meta";
            
            const sizeKB = (doc.file_size / 1024).toFixed(1);
            const sizeStr = sizeKB > 1000 ? `${(sizeKB/1024).toFixed(1)} MB` : `${sizeKB} KB`;
            const pgs = doc.page_count === 1 ? "1 page" : `${doc.page_count} pages`;
            
            meta.textContent = `${sizeStr} • ${pgs}`;

            details.appendChild(name);
            details.appendChild(meta);
            info.appendChild(label);
            info.appendChild(details);

            const btnDelete = document.createElement("button");
            btnDelete.className = "btn-delete-doc";
            btnDelete.title = "Delete document";
            btnDelete.textContent = "✕";
            btnDelete.addEventListener("click", (e) => {
                e.stopPropagation();
                deleteDocument(doc.name);
            });

            item.appendChild(info);
            item.appendChild(btnDelete);
            docList.appendChild(item);
        });

        // Update Select All / Deselect button text
        if (selectedDocuments.length === uploadedDocuments.length && uploadedDocuments.length > 0) {
            btnSelectAll.textContent = "Deselect All";
        } else {
            btnSelectAll.textContent = "Select All";
        }
    }

    function toggleDocumentSelection(name, selected) {
        if (selected) {
            if (!selectedDocuments.includes(name)) {
                selectedDocuments.push(name);
            }
        } else {
            selectedDocuments = selectedDocuments.filter(d => d !== name);
        }
        renderDocumentList();
        renderSuggestedQuestions();
    }

    // Select/Deselect All Document contextual trigger
    btnSelectAll.addEventListener("click", () => {
        if (selectedDocuments.length === uploadedDocuments.length) {
            // Deselect All
            selectedDocuments = [];
        } else {
            // Select All
            selectedDocuments = uploadedDocuments.map(d => d.name);
        }
        renderDocumentList();
        renderSuggestedQuestions();
    });

    // Delete Document
    async function deleteDocument(name) {
        if (!confirm(`Are you sure you want to delete ${name} from your semantic database?`)) {
            return;
        }

        try {
            const res = await fetch(`/api/documents/${encodeURIComponent(name)}`, {
                method: "DELETE"
            });
            if (res.ok) {
                selectedDocuments = selectedDocuments.filter(d => d !== name);
                loadDocuments();
            } else {
                const err = await res.json();
                alert(`Error deleting document: ${err.detail}`);
            }
        } catch (err) {
            console.error("Delete call failed:", err);
        }
    }

    // Document-Specific Suggested Questions Renders
    function renderSuggestedQuestions() {
        suggestionChips.innerHTML = "";
        
        // Find selected documents matching active items
        const activeDocsMetadata = uploadedDocuments.filter(d => selectedDocuments.includes(d.name));
        
        // Collect all unique questions
        let questions = [];
        activeDocsMetadata.forEach(doc => {
            if (doc.suggested_questions && Array.isArray(doc.suggested_questions)) {
                doc.suggested_questions.forEach(q => {
                    if (!questions.includes(q)) questions.push(q);
                });
            }
        });

        if (questions.length > 0) {
            welcomeSuggestions.style.display = "block";
            // Render up to 4 questions to prevent overflowing welcome panel
            questions.slice(0, 4).forEach(q => {
                const chip = document.createElement("button");
                chip.className = "suggestion-chip";
                chip.textContent = q;
                chip.addEventListener("click", () => {
                    chatInput.value = q;
                    chatInput.dispatchEvent(new Event("input"));
                    submitUserQuery();
                });
                suggestionChips.appendChild(chip);
            });
        } else {
            welcomeSuggestions.style.display = "none";
        }
    }

    // File Upload Handler (Drag & Drop + Clicks)
    dropZone.addEventListener("click", () => fileInput.click());
    
    fileInput.addEventListener("change", () => {
        if (fileInput.files.length > 0) {
            handleFileUpload(fileInput.files[0]);
        }
    });

    dropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropZone.classList.add("dragover");
    });

    dropZone.addEventListener("dragleave", () => {
        dropZone.classList.remove("dragover");
    });

    dropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropZone.classList.remove("dragover");
        if (e.dataTransfer.files.length > 0) {
            handleFileUpload(e.dataTransfer.files[0]);
        }
    });

    async function handleFileUpload(file) {
        // Validate type
        const ext = file.name.split('.').pop().toLowerCase();
        if (ext !== 'pdf' && ext !== 'txt') {
            alert("Only PDF and TXT files are supported.");
            return;
        }

        // Validate size
        if (file.size > 10 * 1024 * 1024) {
            alert("Maximum file size is 10MB.");
            return;
        }

        // Setup Form Data
        const formData = new FormData();
        formData.append("file", file);

        // Reset progress block
        uploadProgress.style.display = "block";
        progressFill.style.width = "0%";
        progressFill.style.backgroundColor = "var(--accent)";
        progressStatus.textContent = "Initiating upload...";

        try {
            const headers = {};
            const creds = getActiveCredentials();
            if (creds.apiKey) {
                headers["X-Provider"] = creds.provider;
                headers["X-API-Key"] = creds.apiKey;
            }

            const response = await fetch("/api/upload", {
                method: "POST",
                headers: headers,
                body: formData
            });

            if (!response.ok) {
                let errMsg = "Server upload process failed";
                try {
                    const text = await response.text();
                    try {
                        const err = JSON.parse(text);
                        errMsg = err.detail || errMsg;
                    } catch {
                        errMsg = text || errMsg;
                    }
                } catch (e) {
                    console.error("Failed to read error response:", e);
                }
                throw new Error(errMsg);
            }

            // Stream response chunk by chunk
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split("\n");
                // Keep the last incomplete segment in buffer
                buffer = lines.pop();

                for (const line of lines) {
                    if (line.trim() === "") continue;
                    try {
                        const event = jsonParseSafe(line);
                        if (!event) continue;

                        if (event.status === "processing") {
                            progressStatus.textContent = event.message;
                            
                            // Estimate progress bar fill based on stage indicators
                            if (event.message.includes("[1/4]")) progressFill.style.width = "25%";
                            else if (event.message.includes("[2/4]")) progressFill.style.width = "50%";
                            else if (event.message.includes("[3/4]")) progressFill.style.width = "75%";
                            else if (event.message.includes("[4/4]")) progressFill.style.width = "90%";
                        } else if (event.status === "success") {
                            progressFill.style.width = "100%";
                            progressStatus.textContent = event.message;
                            
                            // Auto select the newly uploaded file
                            if (event.data && event.data.name) {
                                if (!selectedDocuments.includes(event.data.name)) {
                                    selectedDocuments.push(event.data.name);
                                }
                            }
                            
                            setTimeout(() => {
                                uploadProgress.style.display = "none";
                                loadDocuments();
                            }, 2000);
                        } else if (event.status === "error") {
                            progressFill.style.backgroundColor = "#ff5555";
                            progressStatus.textContent = event.message;
                            console.error("Upload error details:", event.message);
                        }
                    } catch (e) {
                        console.warn("Error parsing stream line:", e);
                    }
                }
            }
        } catch (err) {
            progressFill.style.backgroundColor = "#ff5555";
            progressStatus.textContent = `Upload failed: ${err.message}`;
            console.error("File upload failed:", err);
        }
    }

    function jsonParseSafe(str) {
        try {
            return JSON.parse(str);
        } catch {
            return null;
        }
    }

    // Chat Controller & Submissions
    chatForm.addEventListener("submit", (e) => {
        e.preventDefault();
        submitUserQuery();
    });

    // Detect shift+enter on text area to submit or create newline
    chatInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submitUserQuery();
        }
    });

    async function submitUserQuery() {
        const query = chatInput.value.trim();
        if (!query) return;

        // Verify key configured before sending query
        const creds = getActiveCredentials();
        const hasServerKey = (creds.provider === "groq" && hasGroqKey) || (creds.provider === "gemini" && hasGeminiKey);
        if (!hasServerKey && !creds.apiKey) {
            alert("Credentials missing! Click the settings gear in the top right to configure your API key.");
            return;
        }

        // Hide welcome panel if visible
        welcomeScreen.style.display = "none";

        // Append user query to thread
        appendUserMessage(query);

        // Clear input box
        chatInput.value = "";
        chatInput.style.height = "auto";
        btnSend.disabled = true;

        // Append AI response block with loader
        const aiMessageId = ++messageCounter;
        const aiBubble = appendAiPlaceholderMessage(aiMessageId);

        try {
            const headers = { "Content-Type": "application/json" };
            const creds = getActiveCredentials();
            if (creds.apiKey) {
                headers["X-Provider"] = creds.provider;
                headers["X-API-Key"] = creds.apiKey;
            }

            const response = await fetch("/api/chat", {
                method: "POST",
                headers: headers,
                body: JSON.stringify({
                    query: query,
                    documents: selectedDocuments
                })
            });

            if (!response.ok) {
                let errMsg = "Server returned chat error";
                try {
                    const text = await response.text();
                    try {
                        const err = JSON.parse(text);
                        errMsg = err.detail || errMsg;
                    } catch {
                        errMsg = text || errMsg;
                    }
                } catch (e) {
                    console.error("Failed to read error response:", e);
                }
                throw new Error(errMsg);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let accumulatedText = "";
            let rawBuffer = "";

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;

                rawBuffer += decoder.decode(value, { stream: true });

                // Detect sources delimiter block
                const delimiterIndex = rawBuffer.indexOf("\n\n__SOURCES__:");
                if (delimiterIndex !== -1) {
                    // Extract model answer content
                    accumulatedText += rawBuffer.slice(0, delimiterIndex);
                    
                    // Extract remaining raw JSON packet
                    const jsonString = rawBuffer.slice(delimiterIndex + 14);
                    try {
                        const parsedCitations = JSON.parse(jsonString);
                        activeCitationsMap[aiMessageId] = parsedCitations;
                    } catch (e) {
                        console.error("Failed to parse response citations packet:", e);
                    }
                    rawBuffer = ""; // Done parsing
                    break;
                } else {
                    // Save buffer up to safe margin to prevent partial delimiter split issues
                    const margin = 20; // delimiter length + padding
                    if (rawBuffer.length > margin) {
                        accumulatedText += rawBuffer.slice(0, -margin);
                        rawBuffer = rawBuffer.slice(-margin);
                    }
                }

                // Render current stream text securely
                renderStreamingMessage(aiBubble, accumulatedText + rawBuffer);
            }

            // Final render and citation mapper binding
            const finalFullText = accumulatedText + rawBuffer;
            renderFinalMessage(aiBubble, aiMessageId, finalFullText);

        } catch (err) {
            aiBubble.querySelector(".typing-indicator")?.remove();
            const errDiv = document.createElement("div");
            errDiv.style.color = "#ff5555";
            errDiv.style.fontWeight = "600";
            errDiv.textContent = `Error querying AI context: ${err.message}`;
            aiBubble.appendChild(errDiv);
            console.error("Chat failure:", err);
        }
    }

    function appendUserMessage(text) {
        const msg = document.createElement("div");
        msg.className = "message message-user";

        const avatar = document.createElement("div");
        avatar.className = "message-avatar";
        avatar.textContent = "◆";

        const content = document.createElement("div");
        content.className = "message-content";

        const bubble = document.createElement("div");
        bubble.className = "message-bubble";
        
        // Escape HTML to prevent XSS
        bubble.textContent = text;

        content.appendChild(bubble);
        msg.appendChild(avatar);
        msg.appendChild(content);
        chatHistory.appendChild(msg);
        scrollToBottom();
    }

    function appendAiPlaceholderMessage(messageId) {
        const msg = document.createElement("div");
        msg.className = "message message-ai";
        msg.dataset.id = messageId;

        const avatar = document.createElement("div");
        avatar.className = "message-avatar";
        avatar.textContent = "✦";

        const content = document.createElement("div");
        content.className = "message-content";

        const bubble = document.createElement("div");
        bubble.className = "message-bubble";

        // Typing indicator
        const indicator = document.createElement("div");
        indicator.className = "typing-indicator";
        indicator.innerHTML = `
            <div class="typing-dot"></div>
            <div class="typing-dot"></div>
            <div class="typing-dot"></div>
        `;

        bubble.appendChild(indicator);
        content.appendChild(bubble);
        msg.appendChild(avatar);
        msg.appendChild(content);
        chatHistory.appendChild(msg);
        scrollToBottom();

        return bubble;
    }

    function renderStreamingMessage(bubbleElement, rawText) {
        // Remove typing indicator if exists
        const indicator = bubbleElement.querySelector(".typing-indicator");
        if (indicator) indicator.remove();

        // Escape html tags before dynamic parsing to maintain strict XSS security
        const escaped = escapeHtml(rawText);
        
        // Render simple paragraphs
        bubbleElement.innerHTML = parseInlineMarkdown(escaped);
        scrollToBottom();
    }

    function renderFinalMessage(bubbleElement, messageId, rawText) {
        // Clean typing indicator
        bubbleElement.querySelector(".typing-indicator")?.remove();
        
        const escaped = escapeHtml(rawText);
        bubbleElement.innerHTML = parseInlineMarkdown(escaped);

        // Bind click events to the citation links generated
        const citationLinks = bubbleElement.querySelectorAll(".citation-ref");
        citationLinks.forEach(link => {
            const index = parseInt(link.getAttribute("data-source-index"));
            link.addEventListener("click", () => {
                showCitationDetails(messageId, index);
            });
        });
        
        scrollToBottom();
    }

    // HTML Escaping logic to prevent XSS
    function escapeHtml(text) {
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };
        return text.replace(/[&<>"']/g, function(m) { return map[m]; });
    }

    // Mini Custom Markdown & Citation Parser
    function parseInlineMarkdown(text) {
        let parsed = text;
        
        // Replace bold tags: **text** -> <strong>text</strong>
        parsed = parsed.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        
        // Replace inline code tags: `code` -> <code>code</code>
        parsed = parsed.replace(/`(.*?)`/g, '<code>$1</code>');

        // Replace Source references: [Source X] -> <span class="citation-ref" data-source-index="X">X</span>
        parsed = parsed.replace(/\[Source (\d+)\]/g, '<span class="citation-ref" data-source-index="$1">$1</span>');

        // Replace standard brackets if models cite e.g. [1] or [Source 1, Source 2]
        parsed = parsed.replace(/\[Source (\d+),\s*Source (\d+)\]/g, 
            '<span class="citation-ref" data-source-index="$1">$1</span><span class="citation-ref" data-source-index="$2">$2</span>');

        // Simple markdown list parsers
        parsed = parsed.split("\n").map(line => {
            line = line.trim();
            if (line.startsWith("- ")) {
                return `<li>${line.slice(2)}</li>`;
            }
            if (line.startsWith("* ")) {
                return `<li>${line.slice(2)}</li>`;
            }
            return line ? `<p>${line}</p>` : "";
        }).join("");

        // Wrap list groups
        parsed = parsed.replace(/(<li>.*?<\/li>)+/g, '<ul>$&</ul>');
        
        return parsed;
    }

    // Citation Panel Actions
    function showCitationDetails(messageId, sourceIndex) {
        const citations = activeCitationsMap[messageId];
        if (!citations) return;

        const match = citations.find(c => c.source_index === sourceIndex);
        if (!match) return;

        // Clear panel
        citationContent.innerHTML = "";
        
        const card = document.createElement("div");
        card.className = "source-card";

        const header = document.createElement("div");
        header.className = "source-card-header";

        const badge = document.createElement("span");
        badge.className = "source-badge";
        badge.textContent = `SOURCE [${match.source_index}]`;

        const score = document.createElement("span");
        score.className = "source-score";
        score.textContent = `Match Confidence: ${(match.score * 100).toFixed(1)}%`;

        header.appendChild(badge);
        header.appendChild(score);

        const filename = document.createElement("div");
        filename.className = "source-filename";
        filename.textContent = match.document_name;

        const page = document.createElement("div");
        page.className = "source-page";
        page.textContent = match.page_number === 1 && match.document_name.endsWith(".txt") ? "Text Document" : `Page ${match.page_number}`;

        const textDiv = document.createElement("div");
        textDiv.className = "source-text";
        textDiv.textContent = match.text;

        card.appendChild(header);
        card.appendChild(filename);
        card.appendChild(page);
        card.appendChild(textDiv);

        citationContent.appendChild(card);

        // Slide open the drawer
        citationDrawer.classList.add("open");
    }

    function scrollToBottom() {
        chatHistory.scrollTop = chatHistory.scrollHeight;
    }
});
