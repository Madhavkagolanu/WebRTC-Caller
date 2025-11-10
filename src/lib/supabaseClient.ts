import { createClient } from "@supabase/supabase-js";

const supabaseUrl = 'https://oulozgypnmbcatvhwcvg.supabase.co' as string;
const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im91bG96Z3lwbm1iY2F0dmh3Y3ZnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjEzOTI5MzgsImV4cCI6MjA3Njk2ODkzOH0.CVNFCkMUSw5uHgazNs7u3xDsc62Yvu_vW2eFZXSZRQI' as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);