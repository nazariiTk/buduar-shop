import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Send, RefreshCw, ExternalLink } from 'lucide-react';
import { supabase } from '../lib/supabase';
import BoudoirOrnament from './BoudoirOrnament';

const TELEGRAM_BOT_USERNAME = 'BuduarTruskavetsBot';
const POLL_INTERVAL_MS = 3000;
const MAX_POLL_TICKS = 60;

export default function TelegramPhoneVerification({ customer, onRefresh }) {
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [deepLink, setDeepLink] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const ticksRef = useRef(0);

  useEffect(() => {
    if (!waiting || customer?.phone_verified_at) return undefined;

    ticksRef.current = 0;
    const timer = window.setInterval(() => {
      ticksRef.current += 1;
      if (ticksRef.current >= MAX_POLL_TICKS) {
        window.clearInterval(timer);
        setWaiting(false);
        return;
      }
      onRefresh();
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [waiting, customer?.phone_verified_at, onRefresh]);

  if (!customer || customer.phone_verified_at) {
    return null;
  }

  async function startVerification() {
    setError('');
    setCreating(true);
    try {
      const { data, error: rpcError } = await supabase.rpc('create_phone_verification_token');
      if (rpcError) throw rpcError;
      if (!data?.token) {
        throw new Error('Не вдалося згенерувати посилання для підтвердження.');
      }

      const url = `https://t.me/${TELEGRAM_BOT_USERNAME}?start=${data.token}`;
      setDeepLink(url);
      setWaiting(true);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      console.error('Telegram verification start error:', err);
      setError('Не вдалося створити запит на підтвердження. Спробуйте ще раз.');
    } finally {
      setCreating(false);
    }
  }

  async function handleManualCheck() {
    setChecking(true);
    setError('');
    try {
      await onRefresh();
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="bg-surface border border-border/50 p-6 sm:p-7 mb-8 relative">
      <BoudoirOrnament variant="corner" className="w-6 h-6 text-border/60 absolute top-2 left-2 pointer-events-none" />
      <BoudoirOrnament variant="corner" className="w-6 h-6 text-border/60 absolute top-2 right-2 -scale-x-100 pointer-events-none" />

      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 shrink-0 rounded-full bg-primary-light/50 border border-border/40 flex items-center justify-center text-primary mt-0.5">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-serif text-text">Підтвердження номера телефону</h2>
            <p className="text-sm text-text-light mt-1 leading-relaxed max-w-2xl">
              Підтвердіть свій номер через офіційний Telegram-бот «Будуар», щоб захистити акаунт та автоматично прив’язати вашу дисконтну картку й історію покупок із бутиків.
            </p>
            {waiting && deepLink && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-light">
                <span>Очікуємо підтвердження в Telegram…</span>
                <a
                  href={deepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline underline-offset-4 font-medium focus-visible:outline-primary"
                >
                  Відкрити @{TELEGRAM_BOT_USERNAME}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
            {error && (
              <p className="mt-3 text-sm text-danger">{error}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0 md:ml-4">
          <button
            type="button"
            onClick={startVerification}
            disabled={creating}
            className="inline-flex items-center justify-center gap-2 bg-primary text-on-primary hover:bg-primary-hover border border-border/40 px-5 py-2.5 text-xs font-serif uppercase tracking-widest transition-colors disabled:opacity-50 focus-visible:outline-primary"
          >
            <Send className="w-3.5 h-3.5" />
            {creating ? 'Створення...' : 'Підтвердити в Telegram'}
          </button>

          {waiting && (
            <button
              type="button"
              onClick={handleManualCheck}
              disabled={checking}
              className="inline-flex items-center justify-center gap-1.5 border border-border/40 bg-background hover:bg-surface-muted text-text px-4 py-2.5 text-xs font-serif uppercase tracking-widest transition-colors disabled:opacity-50 focus-visible:outline-primary"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              Перевірити статус
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
