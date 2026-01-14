import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthProvider';

const RedirectIfAuth = () => {
  const { auth, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <div>Loading...</div>;
  }

  const publicRoutes = ['/login', '/signup'];
  const isPublicRoute = publicRoutes.includes(location.pathname);

  if (auth?.user && isPublicRoute) {
    return <Navigate to="/window1" replace />;
  }

  if (!auth?.user && !isPublicRoute) {
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
};

export default RedirectIfAuth;