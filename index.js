// index.js - UPDATED with Deep Linking for OAuth
require('dotenv').config();
const express = require('express');
const { google } = require('googleapis');
const { supabase } = require('./supabaseClient');
const crypto = require('crypto');
const oauthSessions = new Map();
const { Readable } = require('stream');

const app = express();
const PORT = process.env.PORT || 8080;

// Parse JSON bodies
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Environment variables
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const GOOGLE_REDIRECT_URI = process.env.BACKEND_REDIRECT_URI;
const FRONTEND_URL = process.env.FRONTEND_URL;

// Validate required env vars
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) {
    console.error('❌ Missing required environment variables!');
    console.error('Required: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, BACKEND_REDIRECT_URI');
    process.exit(1);
}

// OAuth2 Client Setup
const oauth2Client = new google.auth.OAuth2(
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI
);

// CORS setup - Support multiple origins
const allowedOrigins = [
    'https://meltingcoin.app',                                              // Production domain (if you have it)
    'https://meltingcoin-app-607096902483.asia-south1.run.app',           // Frontend Cloud Run URL
    'http://localhost:3000',                                                // Local dev
    'http://localhost:3001',                                                // Local dev (alternative port)
    'capacitor://localhost',                                                // Capacitor iOS
    'http://localhost'                                                      // Capacitor Android
];

app.use((req, res, next) => {
    const origin = req.headers.origin;

    // Check if origin is in allowed list
    if (allowedOrigins.includes(origin)) {
        res.header('Access-Control-Allow-Origin', origin);
    } else if (!origin) {
        // Allow requests with no origin (like mobile apps, Postman)
        res.header('Access-Control-Allow-Origin', '*');
    }

    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.header('Access-Control-Allow-Credentials', 'true');

    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Health check
app.get('/', (req, res) => {
    res.json({ status: 'OK', message: 'Google Drive Backend is running' });
});

// ✅ NEW: OAuth callback with polling (NO DEEPLINKS)
app.get('/oauth2/callback', async (req, res) => {
    const { code, state: sessionToken } = req.query; // ✅ Use sessionToken, not user_id

    if (!code || !sessionToken) {
        return res.send(errorPage('Missing authorization code or session'));
    }

    // Get session data
    const session = oauthSessions.get(sessionToken);

    if (!session) {
        return res.send(errorPage('Session expired. Please try again.'));
    }

    const { user_id } = session;

    try {
        console.log(`🔄 Exchanging code for tokens (user: ${user_id})`);

        const { tokens } = await oauth2Client.getToken(code);
        const expires_at = tokens.expiry_date
            ? new Date(tokens.expiry_date).toISOString()
            : new Date(Date.now() + 60 * 60 * 1000).toISOString();

        const { error } = await supabase
            .from('google_drive_tokens')
            .upsert({
                user_id,
                access_token: tokens.access_token,
                refresh_token: tokens.refresh_token,
                expires_at
            }, { onConflict: 'user_id' });

        if (error) {
            console.error('❌ Database error:', error);
            oauthSessions.set(sessionToken, { ...session, status: 'failed', error: 'database_error' });
            return res.send(errorPage('Failed to save connection'));
        }

        console.log('✅ Drive tokens stored successfully');

        // ✅ Update session status (app will poll for this)
        oauthSessions.set(sessionToken, {
            ...session,
            status: 'success',
            completed_at: Date.now()
        });

        // ✅ Show success page (NO DEEPLINK!)
        res.send(successPage());

    } catch (err) {
        console.error('❌ OAuth error:', err);
        oauthSessions.set(sessionToken, { ...session, status: 'failed', error: 'oauth_failed' });
        res.send(errorPage('Authentication failed'));
    }
});

// In index.js - Update successPage() function
function successPage() {
    return `
        <html>
            <head>
                <title>Connected!</title>
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <script>
                    // ✅ Auto-close after 2 seconds
                    setTimeout(function() {
                        // Try to close the window
                        window.close();
                        
                        // If close didn't work (browser security), redirect to app
                        setTimeout(function() {
                            window.location.href = 'meltingcoin://oauth/success';
                        }, 500);
                    }, 2000);
                </script>
            </head>
            <body style="font-family: Arial; text-align: center; padding: 50px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); min-height: 100vh; margin: 0; display: flex; align-items: center; justify-content: center;">
                <div style="background: white; padding: 40px; border-radius: 20px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); max-width: 400px;">
                    <div style="font-size: 64px; margin-bottom: 20px;">✅</div>
                    <h1 style="color: #2d3748; margin-bottom: 10px;">Google Drive Connected!</h1>
                    <p style="color: #718096; margin-bottom: 20px;">This window will close automatically...</p>
                    <p style="color: #9ca3af; font-size: 14px;">Closing in <span id="countdown">2</span> seconds</p>
                    <button onclick="window.close(); setTimeout(() => { window.location.href = 'meltingcoin://oauth/success'; }, 500);" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; border: none; padding: 15px 30px; border-radius: 10px; font-size: 16px; font-weight: bold; cursor: pointer; margin-top: 10px;">
                        Close Now
                    </button>
                </div>
                <script>
                    // Countdown timer
                    let seconds = 2;
                    const countdown = setInterval(() => {
                        seconds--;
                        const elem = document.getElementById('countdown');
                        if (elem) elem.textContent = seconds;
                        if (seconds <= 0) clearInterval(countdown);
                    }, 1000);
                </script>
            </body>
        </html>
    `;
}


function errorPage(message) {
    return `
        <html>
            <head><title>Connection Failed</title></head>
            <body style="font-family: Arial; text-align: center; padding: 50px;">
                <h1 style="color: #e53e3e;">❌ ${message}</h1>
                <p style="color: #666;">You can close this window and try again.</p>
            </body>
        </html>
    `;
}

app.post('/api/oauth/initiate', (req, res) => {
    const { user_id } = req.body;

    if (!user_id) {
        return res.status(400).json({ error: 'user_id is required' });
    }

    console.log(`🔗 Initiating OAuth for user: ${user_id}`);

    // Generate secure one-time session token
    const sessionToken = crypto.randomBytes(32).toString('hex');

    // Store session (expires in 10 minutes)
    oauthSessions.set(sessionToken, {
        user_id,
        status: 'pending',
        created_at: Date.now(),
        expires_at: Date.now() + (10 * 60 * 1000)
    });

    // Generate OAuth URL with session token
    const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        scope: ['https://www.googleapis.com/auth/drive.file'],
        state: sessionToken, // ✅ Use token instead of user_id
        prompt: 'consent'
    });

    res.json({
        auth_url: authUrl,
        session_token: sessionToken
    });
});

app.post('/upload-to-drive', async (req, res) => {
    console.log('📥 Upload request received');
    console.log('   Headers:', req.headers);
    console.log('   Body keys:', Object.keys(req.body || {}));

    if (!req.body) {
        console.error('❌ req.body is undefined!');
        return res.status(400).json({
            error: 'Request body is missing',
            hint: 'Make sure Content-Type is application/json'
        });
    }

    const { user_id, file_name, file_data, mime_type } = req.body;

    console.log('   User ID:', user_id);
    console.log('   File name:', file_name);
    console.log('   Mime type:', mime_type);
    console.log('   File data length:', file_data?.length);

    if (!user_id || !file_name || !file_data || !mime_type) {
        console.error('❌ Missing required fields');
        return res.status(400).json({
            error: 'Missing required fields',
            received: {
                user_id: !!user_id,
                file_name: !!file_name,
                file_data: !!file_data,
                mime_type: !!mime_type
            }
        });
    }

    try {
        console.log('🔍 Fetching Drive tokens for user:', user_id);

        // Fetch user's Drive tokens from database
        const { data: tokenData, error: tokenError } = await supabase
            .from('google_drive_tokens')
            .select('*')
            .eq('user_id', user_id)
            .single();

        if (tokenError || !tokenData) {
            console.error('❌ No tokens found:', tokenError);
            return res.status(401).json({ error: 'Drive not connected. Please reconnect.' });
        }

        console.log('✅ Tokens found, checking expiry...');

        // Check if token is expired
        const now = new Date();
        const expiresAt = new Date(tokenData.expires_at);

        if (now >= expiresAt) {
            console.log('🔄 Token expired, refreshing...');

            // Refresh the token
            oauth2Client.setCredentials({
                refresh_token: tokenData.refresh_token
            });

            const { credentials } = await oauth2Client.refreshAccessToken();

            console.log('✅ Token refreshed');

            // Update tokens in database
            await supabase
                .from('google_drive_tokens')
                .update({
                    access_token: credentials.access_token,
                    expires_at: new Date(credentials.expiry_date).toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('user_id', user_id);

            oauth2Client.setCredentials(credentials);
        } else {
            console.log('✅ Token still valid');
            oauth2Client.setCredentials({
                access_token: tokenData.access_token,
                refresh_token: tokenData.refresh_token
            });
        }

        console.log('📤 Uploading file to Google Drive...');
        console.log('   File name:', file_name);
        console.log('   File size (base64):', file_data.length);

        // Upload file to Google Drive
        const drive = google.drive({ version: 'v3', auth: oauth2Client });

        const fileMetadata = {
            name: file_name,
            parents: ['root']
        };

        // ✅ Convert base64 Buffer to readable stream
        const buffer = Buffer.from(file_data, 'base64');
        const stream = Readable.from(buffer);

        console.log('   Buffer size:', buffer.length, 'bytes');

        const media = {
            mimeType: mime_type,
            body: stream  // ✅ Stream, not buffer!
        };

        const driveFile = await drive.files.create({
            requestBody: fileMetadata,
            media: media,
            fields: 'id, name, webViewLink'
        });

        console.log('✅ File uploaded successfully to Drive!');
        console.log('   File ID:', driveFile.data.id);
        console.log('   File name:', driveFile.data.name);
        console.log('   Web link:', driveFile.data.webViewLink);

        res.json({
            success: true,
            file: driveFile.data
        });

    } catch (error) {
        console.error('❌ Upload error:', error);
        console.error('   Error name:', error.name);
        console.error('   Error message:', error.message);
        console.error('   Error stack:', error.stack);

        res.status(500).json({
            error: 'Failed to upload file',
            details: error.message
        });
    }
});

app.get('/api/oauth/status', (req, res) => {
    const { session_token } = req.query;

    if (!session_token) {
        return res.status(400).json({ error: 'session_token required' });
    }

    const session = oauthSessions.get(session_token);

    if (!session) {
        return res.json({ status: 'expired' });
    }

    // Return status without exposing sensitive data
    res.json({
        status: session.status, // 'pending', 'success', 'failed'
        error: session.error || null
    });

    // Cleanup completed sessions after 5 seconds
    if (session.status !== 'pending') {
        setTimeout(() => oauthSessions.delete(session_token), 5000);
    }
});
app.listen(PORT, () => {
    console.log(`🚀 Backend running on port ${PORT}`);
});

// Clean up expired sessions every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [token, session] of oauthSessions.entries()) {
        if (now > session.expires_at) {
            oauthSessions.delete(token);
            console.log(`🧹 Cleaned up expired session: ${token.substring(0, 8)}...`);
        }
    }
}, 5 * 60 * 1000);
