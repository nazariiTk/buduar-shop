import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';

export default function AuthCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let settled = false;

    const finish = (session) => {
      if (!active || settled) return;
      if (session) {
        settled = true;
        navigate('/account', { replace: true });
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) finish(session);
    });

    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active || settled) return;
      if (sessionError) {
        settled = true;
        setError('Не вдалося підтвердити email. Спробуйте ще раз.');
        return;
      }
      if (data.session) {
        finish(data.session);
      }
    });

    const timeoutId = setTimeout(() => {
      if (!active || settled) return;
      settled = true;
      setError('Не вдалося підтвердити email. Посилання може бути застарілим.');
    }, 5000);

    return () => {
      active = false;
      clearTimeout(timeoutId);
      subscription.unsubscribe();
    };
  }, [navigate]);

  return (
    <div className="max-w-xl mx-auto px-4 py-16 text-center">
      {error ? (
        <>
          <h1 className="text-2xl font-serif text-text mb-4">Помилка підтвердження</h1>
          <p className="text-danger">{error}</p>
        </>
      ) : (
        <p className="text-lg text-text-light">Підтверджуємо email...</p>
      )}
    </div>
  );
}
