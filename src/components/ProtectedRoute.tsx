import { Spinner } from '@/components/profile/ui';
import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <Spinner />
      </div>
    );
  }

  if (!isAuthenticated) {
    // Il n'existe pas de route /login : la connexion passe par /create-account.
    return <Navigate to="/create-account" replace />;
  }

  return <>{children}</>;
};

export default ProtectedRoute;
