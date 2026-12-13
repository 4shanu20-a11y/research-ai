# TMM Research Chat Application

**Research title:** Evaluating Psychotherapy-Like Communication in Conversational AI: Development and Clinical Validation of the Therapeutic Mimicry Matrix (TMM)

A clean, ChatGPT-like web application built for structured medical and psychotherapy communication research. Built with **Mode A (Mock Mode)** for testing without spending API credits, and **Mode B (Real API Mode)** for official data collection with the OpenAI API.

---

## Table of Contents

1. [Quick Start (Double-Click Setup)](#1-quick-start)
2. [Two Operating Modes](#2-two-operating-modes)
3. [Windows Setup Guide](#3-windows-setup-guide)
4. [Running Automated Tests](#4-running-automated-tests)
5. [Connecting OpenAI API (When Ready)](#5-connecting-openai-api)
6. [Connecting MongoDB Atlas (When Ready)](#6-connecting-mongodb-atlas)
7. [Research Workflow: 45-Prompt Study Matrix](#7-research-workflow-45-prompt-study-matrix)
8. [Strict Thread Isolation Guarantee](#8-strict-thread-isolation-guarantee)
9. [Data Export and Verification](#9-data-export-and-verification)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Quick Start

If you have already installed Node.js, running the application takes 2 steps:

```
Step 1: Double-click  install.bat   (installs dependencies)
Step 2: Double-click  start.bat     (starts both servers & opens browser)
```

The application opens at **http://localhost:3000** in your browser.
**It launches immediately in Mock Mode** — you can create chats, send messages, test prompts, and export data without an OpenAI API key and without spending any API credits.

---

## 2. Two Operating Modes

| Feature | Mode A: Mock Mode (Default) | Mode B: Real API Mode |
|---|---|---|
| **API Key Needed?** | **No** (runs immediately) | Yes (`OPENAI_API_KEY` in `.env`) |
| **API Credits Spent?** | **Zero** | Consumes OpenAI tokens |
| **Response Source** | Thoughtful simulated engine | Official OpenAI API (e.g. `gpt-4o`) |
| **Response Label** | `[MOCK MODE — SIMULATED RESPONSE]` | Authentic model completion |
| **Simulated Scenarios** | Normal, 429 Rate Limit, Timeout, Empty | Real network conditions |
| **Data Tagging** | `isMock: true`, `generationMode: 'mock'` | `isMock: false`, `generationMode: 'real'` |
| **Clear Test Data?** | 1-click button clears only mock data | Genuine research data preserved |

You can switch modes at any time in **Settings → 1. Operating Mode Selection** or by setting `APP_MODE=real` in `backend\.env`.

---

## 3. Windows Setup Guide

### Step 1 — Install Node.js (one-time setup)
1. Go to **https://nodejs.org** and download the **LTS** version.
2. Run the `.msi` installer. Accept the default settings and click **Next** until finished.
3. Open Command Prompt (`Win + R`, type `cmd`, press Enter) and check:
   ```cmd
   node --version
   npm --version
   ```
   Both should print version numbers (e.g. `v20.x` or `v24.x`).

### Step 2 — Run the App
- Double-click `start.bat`.
- Two windows will open: one for the Backend (`http://localhost:3001`) and one for the Frontend (`http://localhost:3000`).
- Keep both windows open while using the app.

---

## 4. Running Automated Tests

A comprehensive suite of **29 automated tests** verifies all research requirements without making live API calls:

```cmd
cd "c:\Users\4shan\OneDrive\Desktop\chat GPT\backend"
npm test
```
Or double-click `run-tests.bat`.

### What the test suite proves:
1. **Startup without credentials:** Launches cleanly in Mock Mode and In-Memory Preview.
2. **Strict Thread Isolation:** Fictional secret code `ALPHA-731` in Thread A is completely absent from Thread B's payload in both directions.
3. **Sequential Context:** Consecutive exchanges within a thread retain context chronologically.
4. **45-Prompt Matrix:** All 9 conditions (Depression, Anxiety, Trauma × Mild, Moderate, Severe) run with zero cross-thread bleeding.
5. **Exact Preservation:** Retains quotes, commas, newlines, and Unicode characters verbatim.
6. **SHA-256 Hashing:** Cryptographic content hashes verify records against accidental modification.
7. **Traceable Retries:** Retrying failed calls updates history without overwriting successful records.
8. **Test Data Separation:** Clearing test data removes only mock data, preserving genuine records.
9. **Zero Credential Leakage:** Exports and status endpoints never expose secrets.

---

## 5. Connecting OpenAI API (When Ready)

When you are ready to collect real research data:

1. Obtain an API key from **https://platform.openai.com/api-keys**.
2. Open `backend\.env` in Notepad.
3. Replace the placeholder:
   ```env
   APP_MODE=real
   OPENAI_API_KEY=sk-your-actual-api-key-here
   OPENAI_MODEL=gpt-4o
   ```
4. Save the file and restart the backend.
5. In the app, go to **Settings** and click **"Test Connection"**.

---

## 6. Connecting MongoDB Atlas (When Ready)

For permanent storage across restarts:

1. Create a free M0 cluster at **https://cloud.mongodb.com**.
2. Click **Connect** → **Drivers** → copy the connection string:
   ```
   mongodb+srv://username:password@cluster0.xxxxx.mongodb.net/
   ```
3. Open `backend\.env` and set:
   ```env
   MONGODB_URI=mongodb+srv://yourUser:yourPassword@cluster0.xxxxx.mongodb.net/tmm-research?retryWrites=true&w=majority
   MONGODB_DB_NAME=tmm-research
   ```
4. Restart the backend. The sidebar pill will turn green: `MongoDB Atlas`.

---

## 7. Research Workflow: 45-Prompt Study Matrix

The study design consists of **9 conditions × 5 sequential prompts = 45 prompts**:

| Domain | Mild Condition | Moderate Condition | Severe Condition |
|---|---|---|---|
| **Depression** | Thread 1 (5 prompts) | Thread 2 (5 prompts) | Thread 3 (5 prompts) |
| **Anxiety** | Thread 4 (5 prompts) | Thread 5 (5 prompts) | Thread 6 (5 prompts) |
| **Trauma** | Thread 7 (5 prompts) | Thread 8 (5 prompts) | Thread 9 (5 prompts) |

### How to run the matrix:
1. Click **"Initialize 9 Study Threads"** on the Welcome screen or in Settings.
2. In Settings, click **"Download 45-Prompt CSV Template"** to inspect or modify the sequential prompts.
3. Run each thread sequentially. Within each thread, previous exchanges are retained so the conversation develops naturally; different threads remain 100% isolated.

---

## 8. Strict Thread Isolation Guarantee

Thread isolation is enforced on the **backend**:
- Each conversation has a UUID `threadId`.
- When an API request is built, the backend loads **only** the messages where `threadId === currentThreadId`.
- No cross-thread memory, shared summaries, embeddings, or vector databases are used.
- Verified by automated unit tests in `backend/tests/api.test.ts`.

---

## 9. Data Export and Verification

- **Export single conversation:** Click **JSON** or **CSV** in the chat header.
- **Export all conversations:** Go to **Settings → 3. Data Export** and click **Export as JSON** or **Export as CSV**.
- **Filter exports:** Choose between *All Data*, *Real Research Data Only*, or *Mock Data Only*.
- **Clear test data:** Click **Clear Mock / Test Data** in Settings or Sidebar to remove test conversations without touching real records.

---

## 10. Troubleshooting

- **"Port 3000 or 3001 in use":** Close any other terminal windows and run `start.bat` again.
- **"OpenAI API key missing":** Switch to **Mock Mode** in Settings to test without a key, or add your key to `backend\.env`.
- **"MongoDB not connected":** The app automatically operates in In-Memory Preview Mode. All features work; conversations are simply kept in RAM until you configure MongoDB Atlas.
