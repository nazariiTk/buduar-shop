import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';

export default function ProtectedRoute({ children }) {
  const [session, setSession] = useState(undefined);
  const [adminCheck, setAdminCheck] = useState({ userId: null, isAdmin: false });

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(
      ({ data }) => {
        if (active) setSession(data.session ?? null);
      },
      () => {
        if (active) setSession(null);
      }
    );

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession ?? null);
      if (!nextSession) {
        setAdminCheck({ userId: null, isAdmin: false });
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!userId) return;

    let active = true;

    supabase.rpc('is_sync_admin').then(
      ({ data, error }) => {
        if (active) {
          setAdminCheck({ userId, isAdmin: !error && data === true });
        }
      },
      () => {
        if (active) {
          setAdminCheck({ userId, isAdmin: false });
        }
      }
    );

    return () => {
      active = false;
    };
  }, [userId]);

  const isCheckingAdmin = Boolean(userId) && adminCheck.userId !== userId;
  const isAdmin = userId ? adminCheck.isAdmin : false;

  if (session === undefined || isCheckingAdmin) {
    return (
      <div className="min-h-screen bg-background text-text-light flex items-center justify-center p-6">
        <p className="text-sm font-serif tracking-wider uppercase animate-pulse">
          Перевірка доступу...
        </p>
      </div>
    );
  }

  if (!session) return <Navigate to="/admin/login" replace />;

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="bg-surface border border-border/40 rounded-lg p-8 max-w-md w-full text-center shadow-sm">
          <h1 className="text-2xl font-serif font-bold text-danger mb-3">
            Доступ заборонено
          </h1>
          <p className="text-text-light text-sm mb-6">
            Цей обліковий запис не має прав адміністратора.
          </p>
          <button
            onClick={() => supabase.auth.signOut().catch((err) => console.error('Sign out error:', err))}
            className="px-6 py-2.5 bg-primary text-on-primary hover:bg-primary-hover rounded text-sm font-medium transition-colors"
          >
            Вийти
          </button>
        </div>
      </div>
    );
  }

  return children;
}
