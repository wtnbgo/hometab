-- Add PKCE code_verifier to oauth_states for OAuth 2.0 S256 PKCE support
ALTER TABLE oauth_states ADD COLUMN code_verifier TEXT;
