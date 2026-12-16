/**
 * Supabase Client Configuration
 * Primary database and auth provider for the WhatsApp Task Manager
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// The publishable project URL and anon key are public by design — they ship in
// the frontend bundle (frontend/src/config/supabase.ts). Falling back to them
// here exposes nothing new and keeps a misconfigured deployment functional for
// user-authenticated, RLS-scoped operations. The service-role key is NEVER
// given a fallback: it must come from the environment, always.
const DEFAULT_SUPABASE_URL = 'https://houtddtglcbvlsdzwrnl.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhvdXRkZHRnbGNidmxzZHp3cm5sIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTkyMjIzMDAsImV4cCI6MjA3NDc5ODMwMH0.wAasm8o58aJH1GLBeHJCJz315r9ysSlGz6hkP6PUs1E';

// Only fall back in production: in development and tests the missing-env path
// deliberately selects the in-memory hybrid services, and silently talking to
// the real project would both break the demo harness and pollute real data.
// RENDER=true is set automatically on Render deployments and covers cases where
// the service was created without an explicit NODE_ENV.
const useFallback = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
const supabaseUrl = process.env.SUPABASE_URL || (useFallback ? DEFAULT_SUPABASE_URL : '');
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || (useFallback ? DEFAULT_SUPABASE_ANON_KEY : '');
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

let supabase: SupabaseClient | null = null;
let supabaseAdmin: SupabaseClient | null = null;

// Create anon client (for RLS-protected operations)
if (supabaseUrl && supabaseUrl.startsWith('http') && supabaseAnonKey) {
  supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: false // Server-side, no session persistence
    }
  });
  console.log('✅ Supabase client initialized');
} else {
  console.warn('⚠️  Warning: Supabase credentials not configured');
  console.warn('   Set SUPABASE_URL and SUPABASE_ANON_KEY in .env');
}

// Create admin/service-role client (bypasses RLS for server-side operations)
if (supabaseUrl && supabaseUrl.startsWith('http') && supabaseServiceKey) {
  supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
  console.log('✅ Supabase admin client initialized (service role)');
} else {
  // Fall back to anon client for admin operations
  supabaseAdmin = supabase;
  if (supabase) {
    console.log('ℹ️  Using anon key for admin operations (set SUPABASE_SERVICE_ROLE_KEY for production)');
  }
}

export { supabase, supabaseAdmin, supabaseUrl, supabaseAnonKey };


// True only when a real service-role key is configured. `supabaseAdmin` may
// fall back to the anon client for DB compatibility, so truthiness alone must
// not be treated as proof that privileged auth.admin APIs are available.
export function hasSupabaseServiceRole(): boolean {
  return !!(supabaseUrl && supabaseUrl.startsWith('http') && supabaseServiceKey);
}

// Check if Supabase is properly configured
export function hasSupabaseCredentials(): boolean {
  return !!(supabaseUrl && supabaseUrl.startsWith('http') && supabaseAnonKey);
}

// Get a working Supabase client (prefer admin, fallback to anon)
export function getSupabaseClient(): SupabaseClient {
  const client = supabaseAdmin || supabase;
  if (!client) {
    throw new Error('Supabase not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env');
  }
  return client;
}

/**
 * Create a per-request authenticated Supabase client using a user's JWT.
 * This ensures RLS policies see auth.uid() correctly for the authenticated role.
 * Use this when making DB queries on behalf of a specific user.
 */
export function createAuthenticatedClient(jwt: string): SupabaseClient {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase not configured');
  }
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

// Database types matching Supabase schema
export interface DbMessage {
  id?: string;
  user_id?: string;
  sender: string;
  chat_name: string | null;
  timestamp: string;
  content: string;
  message_type: string;
  classification: string | null;
  decision: string | null;
  priority: string | null;
  ai_reasoning: string | null;
  metadata: any;
  created_at?: string;
  updated_at?: string;
}

export interface DbActionItem {
  id?: string;
  user_id?: string;
  message_id: string | null;
  title: string;
  description: string | null;
  sender: string;
  chat_name: string | null;
  priority: string;
  status: string;
  category: string;
  due_date: string | null;
  due_time: string | null;
  tags: string[];
  original_message: string;
  ai_confidence: number;
  completed_at: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbProfile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbRule {
  id?: string;
  user_id?: string;
  rule_type: string;
  contact_name: string | null;
  group_name: string | null;
  keywords: string[] | null;
  priority: string | null;
  category: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DbWhatsappSession {
  id?: string;
  user_id?: string;
  session_id: string;
  key: string;
  value: any;
  updated_at?: string;
}
