// AuthContext — authentication context for the Flyby web app.
// Provides sign-in/sign-out state and user info to components.
import { createContext, useContext, type ReactNode, useState, useCallback } from 'react'

interface AuthContextType {
  isSignedIn: boolean
  user: { id: string; email: string } | null
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  logout: () => void
  isLoading: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<{ id: string; email: string } | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const signIn = useCallback(async () => {
    setIsLoading(true)
    setUser({ id: 'auth-user', email: 'user@example.com' })
    setIsLoading(false)
  }, [])

  const signOut = useCallback(async () => {
    setIsLoading(true)
    setUser(null)
    setIsLoading(false)
  }, [])

  const logout = useCallback(() => {
    setUser(null)
  }, [])

  const value: AuthContextType = {
    isSignedIn: user !== null,
    user,
    signIn,
    signOut,
    logout,
    isLoading,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
