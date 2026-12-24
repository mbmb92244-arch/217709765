# YouTube האישי — אתר ותוסף Chrome

שרת ואתר לניגון סרטוני YouTube, הצגת ערוצים וחיפוש, והורדת **MP4 / MP3** כולל מחולל תוסף Chrome (Manifest V3).

## פריסה בחינם ב־Render (ללא חשבון Google Cloud)

1. העלה את הפרויקט למאגר **ציבורי (Public)** ב־GitHub (אין בפרויקט מפתחות פרטיים או קובץ `.env`).
2. היכנס ל־[Render](https://render.com) ובחר **New -> Web Service** (או **Blueprint** — הקובץ `render.yaml` כבר מוכן).
3. חבר את המאגר שלך ב־GitHub. ב־Render יזוהה אוטומטית `Dockerfile` שמתקין מראש את **Node.js**, **Python 3**, **FFmpeg** ו־**curl**.
4. לחץ **Deploy** והמתן לסיום הבנייה.
5. פתח את הקישור שתקבל מ־Render (בסגנון `https://xxx.onrender.com`), היכנס בתפריט ל־**תוסף לדפדפן Chrome**, לחץ **בדוק חיבור** ואז **הורד תוסף כרום (ZIP)**.
6. חלץ את ה־ZIP לתיקייה, פתח `chrome://extensions`, הפעל **מצב מפתחים** ולחץ **טעינת פריט לא ארוז (Load unpacked)**.

> **הערה על אבטחה במאגר ציבורי:** אין לשים מפתחות סודיים או קבצי `.env` במאגר. הגדרת `TOKEN_KEY` נוצרת אוטומטית על ידי Render דרך `render.yaml`. קובץ `firebase-applet-config.json` מכיל רק מזהי צד־לקוח ציבוריים של Firebase Auth (לא סודות שרת).
