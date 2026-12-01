import { Router } from 'express';
import crypto from 'node:crypto';
import { config } from './config.js';

export const authRouter = Router();

async function discordRequest(path, accessToken) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Discord API returned ${response.status}`);
  return response.json();
}

async function refreshDiscordToken(user) {
  if (user.expiresAt && user.expiresAt > Date.now() + 60000) return;
  if (!user.refreshToken) throw new Error('Discord session expired; please sign in again.');
  const response = await fetch('https://discord.com/api/v10/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.discord.clientId, client_secret: config.discord.clientSecret, grant_type: 'refresh_token', refresh_token: user.refreshToken }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('Discord session refresh failed');
  const token = await response.json();
  user.accessToken = token.access_token;
  user.refreshToken = token.refresh_token || user.refreshToken;
  user.expiresAt = Date.now() + Number(token.expires_in || 3600) * 1000;
}

export async function roleFor(user) {
  if (user.id === config.discord.ownerId) return 'owner';
  await refreshDiscordToken(user);
  const member = await discordRequest(`/users/@me/guilds/${config.discord.guildId}/member`, user.accessToken);
  return (member.roles || []).some(role => config.discord.adminRoleIds.includes(role)) ? 'admin' : 'member';
}

export function requireUser(req, res, next) {
  if (!req.session?.user) return res.status(401).json({ error: 'Discord login required' });
  next();
}

export async function requireAdmin(req, res, next) {
  try {
    if (!req.session?.user) return res.status(401).json({ error: 'Login required' });
    const role = await roleFor(req.session.user);
    if (!['owner', 'admin'].includes(role)) return res.status(403).json({ error: 'Insufficient permissions' });
    req.adminRole = role;
    next();
  } catch (error) {
    console.warn('Admin role verification failed:', error.message);
    res.status(403).json({ error: 'Could not verify Discord server roles' });
  }
}

export function requireOwner(req, res, next) {
  requireAdmin(req, res, () => {
    if (req.adminRole !== 'owner') return res.status(403).json({ error: 'Owner permission required' });
    next();
  });
}

authRouter.get('/discord', (req, res) => {
  const state = crypto.randomBytes(32).toString('hex');
  req.session.oauthState = state;
  req.session.save(error => {
    if (error) return res.status(500).json({ error: 'Could not start login session' });
    const url = new URL('https://discord.com/oauth2/authorize');
    url.searchParams.set('client_id', config.discord.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', config.discord.redirectUri);
    url.searchParams.set('scope', 'identify guilds.members.read');
    url.searchParams.set('state', state);
    res.json({ url: url.toString() });
  });
});

authRouter.get('/discord/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    const expectedState = req.session.oauthState;
    const stateMatches = typeof state === 'string' && typeof expectedState === 'string' && Buffer.byteLength(state) === Buffer.byteLength(expectedState) && crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expectedState));
    if (typeof code !== 'string' || !stateMatches) {
      return res.status(400).send('Invalid OAuth state. Please restart Discord login.');
    }
    delete req.session.oauthState;
    const tokenResponse = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.discord.clientId,
        client_secret: config.discord.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.discord.redirectUri
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!tokenResponse.ok) throw new Error('Discord token exchange failed');
    const token = await tokenResponse.json();
    const user = await discordRequest('/users/@me', token.access_token);
    const member = await discordRequest(`/users/@me/guilds/${config.discord.guildId}/member`, token.access_token);
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.user = {
      id: user.id,
      username: user.global_name || user.username,
      avatar: user.avatar,
      accessToken: token.access_token,
      refreshToken: token.refresh_token || null,
      expiresAt: Date.now() + Number(token.expires_in || 3600) * 1000,
      roles: member.roles || []
    };
    await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
    res.redirect(config.frontendSuccessUrl || '/');
  } catch (error) {
    console.error('Discord OAuth callback failed:', error.message);
    res.status(401).send('Discord login failed. Check server membership and OAuth redirect configuration.');
  }
});

authRouter.post('/logout', (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: 'Could not end session' });
    res.clearCookie('velora.sid', { httpOnly: true, secure: config.nodeEnv === 'production', sameSite: 'none', path: '/' });
    res.json({ ok: true });
  });
});

authRouter.get('/me', requireUser, async (req, res) => {
  try {
    const role = await roleFor(req.session.user);
    res.json({ user: { id: req.session.user.id, username: req.session.user.username, avatar: req.session.user.avatar }, role });
  } catch {
    res.status(403).json({ error: 'Server membership verification failed' });
  }
});
