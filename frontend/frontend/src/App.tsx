import { Navigate, BrowserRouter, Routes, Route } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import Layout from './components/Layout'
import { lazy, Suspense } from 'react'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Settings = lazy(() => import('./pages/Settings'))
const Connect = lazy(() => import('./pages/Connect'))
const ActionItems = lazy(() => import('./pages/ActionItems'))
const Search = lazy(() => import('./pages/Search'))
const Analytics = lazy(() => import('./pages/Analytics'))
const Digest = lazy(() => import('./pages/Digest'))
const Login = lazy(() => import('./pages/Login'))
const Landing = lazy(() => import('./pages/Landing'))
const Register = lazy(() => import('./pages/Register'))

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-gray-500">Loading…</div>}>
        <Routes>
          {/* Public Routes */}
          <Route path="/welcome" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          
          {/* Protected Routes */}
          <Route path="/" element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }>
            <Route index element={<Connect />} />
            <Route path="connect" element={<Connect />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="inbox" element={<Navigate to="/dashboard" replace />} />
            <Route path="tasks" element={<ActionItems />} />
            <Route path="actions" element={<Navigate to="/tasks" replace />} />
            <Route path="search" element={<Search />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="digest" element={<Digest />} />
            <Route path="gmail" element={<Dashboard />} />
            <Route path="settings" element={<Settings />} />
            {/* Unknown paths rendered a blank white page with no feedback —
                redirect to the app root instead (surfaced by the browser-driven
                verification lane). */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
