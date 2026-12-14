# ChatBook Studio (Cloudflare Pages + R2 Edition)

Turn Instagram (and WhatsApp) chat exports into compact, print-ready 2-column A5 books directly in your browser—with **inline photos** and **automatic scannable QR codes** for videos and voice notes stored in Cloudflare R2.

## Folder Structure
```
chatbook-studio/
├── index.html                   # Complete serverless browser app
├── functions/
│   ├── api/
│   │   └── upload.js            # Serverless endpoint that stores videos & voice notes in R2
│   └── media/
│       └── [[path]].js          # Serverless endpoint that streams R2 media when QR codes are scanned
├── .gitignore
└── README.md
```

## How to Deploy Free on GitHub + Cloudflare Pages

### Step 1: Upload to GitHub
1. Create a new repository on GitHub (e.g., `chatbook-studio`).
2. Upload all files inside this folder (`index.html`, `functions/`, `README.md`, `.gitignore`) to the root of your repository.

### Step 2: Connect to Cloudflare Pages
1. Log in to the [Cloudflare Dashboard](https://dash.cloudflare.com/) and go to **Workers & Pages**.
2. Click **Create** -> **Pages** -> **Connect to Git**.
3. Select your `chatbook-studio` GitHub repository.
4. Leave **Framework preset** as `None`, **Build command** empty, and **Build output directory** as `/` (or `.`).
5. Click **Save and Deploy**.

### Step 3: Bind Your R2 Bucket (For Automatic Video & Voice Note Storage)
1. In the Cloudflare Dashboard, go to **R2 Object Storage** and click **Create bucket** (e.g., `chatbook-media`).
2. Go back to **Workers & Pages** -> select your `chatbook-studio` Pages project -> **Settings** -> **Bindings**.
3. Click **Add** -> **R2 bucket**:
   - **Variable name:** `MEDIA_BUCKET` (must match exactly)
   - **R2 bucket:** select `chatbook-media`
4. Click **Save**, then trigger a redeploy (**Deployments** -> **Retry deployment**) so the binding takes effect.

## How It Works
- **During Upload / Processing:** When you import an Instagram `.zip` archive on your hosted Cloudflare Pages site, ChatBook Studio automatically detects `/api/upload`, uploads every video and voice note to your R2 bucket, and generates permanent scannable QR codes pointing to `https://your-site.pages.dev/media/<bookId>/<filename>`.
- **Photos:** Rendered directly inline inside the chat bubbles.
- **Large Chats (1,000+ pages):** Use the **Interval** date filter to export clean 250–300 page volumes via **Print / Save A5 PDF**.
