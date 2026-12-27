# SCHOOL+ 2-Number Smart WhatsApp AI Assistant (Baileys + Gemini 2.5 Flash)

Yeh ek lightweight standalone Node.js bot hai jo **Sirf Incoming Messages** ka jawab deta hai (Bulk messaging aapke **NSTA Messenger** se hi jayegi, jisse WhatsApp number surakshit rehta hai).

## Features
- **2 Numbers Ek Saath:** Ek hi server par 2 WhatsApp Business/Personal numbers (`/qr/1` aur `/qr/2`) link kar sakte hain.
- **Registered Parent Auto-Detect:** SCHOOL+ Admin Panel se synced parent list check karke Registered Parent ko unke bachche ki basic info deta hai, aur Unknown/New numbers ko sirf public admission/school info deta hai.
- **Personal Chat Protection + Human Takeover:**
  - Groups, Status aur Family Ignore list par kabhi reply nahi karta.
  - Jaise hi aap phone se khud koi message bhejte hain, bot us chat me **2 ghante** ke liye apne aap pause ho jata hai.
- **Supabase Session Backup:** Render/Koyeb restart hone par bhi session Supabase me safe rehta hai — baar-baar QR scan nahi karna padta.

## 4-Step Setup Guide
1. **Free Gemini API Key:** https://aistudio.google.com par jakar `AIzaSy...` API Key banayein.
2. **GitHub Repo:** Naya GitHub repository (`lmps-whatsapp-bot`) banakar is folder ki saari files (`package.json`, `index.js`, `.env.example`, `README.md`) upload karein.
3. **Free Hosting (Render.com / Koyeb.com):**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Environment Variables me `GEMINI_API_KEY`, `SCHOOL_ID` (SCHOOL+ panel se copy karein), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (Supabase Settings → API → `service_role` secret key — Parent/Student/Fee data padhne ke liye zaroori), aur `SUPABASE_ANON_KEY` daalein.
4. **QR Scan & 24x7 Ping:**
   - Deploy hone ke baad `https://your-bot-url.onrender.com/qr` kholein aur dono WhatsApp numbers ko **Linked Devices → Link a Device** se scan karein.
   - https://cron-job.org par free account banakar apne bot URL par har **10 minute** ka HTTP ping lagayein taaki free server 24x7 active rahe.
