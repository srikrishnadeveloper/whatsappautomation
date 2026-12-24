/**
 * Protected Route Component
 * Wraps routes that require authentication
 */

import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Loader2, MessageSquare } from 'lucide-react';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  // Show loading screen while checking auth state
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#DCF8C6] via-white to-[#E8F5E9] dark:from-gray-900 dark:via-gray-800 dark:to-gray-900">
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-[#25D366] rounded-2xl mb-4 shadow-lg animate-pulse">
            <MessageSquare className="w-8 h-8 text-white" />
          </div>
          <div className="flex items-center justify-center gap-2 text-gray-600 dark:text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>Loading...</span>
          </div>
        </div>
      </div>
    );
  }

  if (import.meta.env.VITE_DEMO_BYPASS === '1') return <>{children}</>;

  // Browser-local demo: the visitor explicitly chose to explore the fixture
  // workspace — no account exists or is needed. Activation is always
  // visitor-initiated (never automatic), so this bypass can never mask a
  // real sign-out.
  try {
    if (localStorage.getItem('mindline.browser-demo.active') === '1') return <>{children}</>;
  } catch {}


  // Redirect signed-out visitors to the public landing page
  if (!user) {
    // Save the attempted location so we can redirect after login
    return <Navigate to="/welcome" state={{ from: location.pathname }} replace />;
  }

  // Render the protected content
  return <>{children}</>;
}
