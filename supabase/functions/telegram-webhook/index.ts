import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { Buffer } from 'node:buffer'
import { timingSafeEqual } from 'node:crypto'

const ACCOUNT_URL = 'https://www.buduar.pp.ua/account'
const START_TOKEN_REGEX = /^\/start(?:@\w+)?\s+([a-f0-9]{16,64})$/i

interface TelegramUser {
  id: number
  username?: string
  first_name?: string
}

interface TelegramChat {
  id: number
}

interface TelegramContact {
  phone_number: string
  user_id?: number
}

interface TelegramMessage {
  chat?: TelegramChat
  from?: TelegramUser
  text?: string
  contact?: TelegramContact
}

interface TelegramUpdate {
  message?: TelegramMessage
}

interface VerificationTokenRow {
  id: number
  token: string
}

interface CompleteVerificationResult {
  status?: string
  discount_percent?: number
  total_spent?: number
  phone?: string
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8')
  const bufB = Buffer.from(b, 'utf-8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

async function sendTelegramMessage(
  botToken: string,
  chatId: number,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<void> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  }
  if (replyMarkup) {
    body.reply_markup = replyMarkup
  }

  const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!resp.ok) {
    console.error(`Telegram sendMessage failed: ${resp.status}`)
  }
}

serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN')
  const webhookSecret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!botToken || !webhookSecret || !supabaseUrl || !serviceKey) {
    console.error('telegram-webhook missing required env vars')
    return new Response(JSON.stringify({ error: 'Server misconfigured' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const receivedSecret = req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? ''
  if (!receivedSecret || !safeEqual(receivedSecret, webhookSecret)) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  let update: TelegramUpdate
  try {
    const parsed: unknown = await req.json()
    if (!parsed || typeof parsed !== 'object') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    update = parsed as TelegramUpdate
  } catch {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const message = update.message
  const chatId = message?.chat?.id
  const from = message?.from
  if (!message || typeof chatId !== 'number' || !from || typeof from.id !== 'number') {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const supabase = createClient(supabaseUrl, serviceKey)

  try {
    // Branch 1: /start <token>
    if (typeof message.text === 'string' && message.text.startsWith('/start')) {
      const match = START_TOKEN_REGEX.exec(message.text.trim())
      const token = match?.[1]

      if (!token) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `Вітаємо в «Будуар»! Щоб підтвердити номер телефону та прив’язати дисконтну картку, перейдіть у свій <a href="${ACCOUNT_URL}">Особистий кабінет</a> і натисніть «Підтвердити в Telegram».`,
        )
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const nowIso = new Date().toISOString()
      const { data: tokData, error: tokError } = await supabase
        .from('phone_verification_tokens')
        .select('id, token')
        .eq('token', token)
        .is('used_at', null)
        .gt('expires_at', nowIso)
        .maybeSingle()

      if (tokError) throw tokError
      const tokRow = tokData as VerificationTokenRow | null

      if (!tokRow) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `Це посилання недійсне або його термін дії минув. Будь ласка, згенеруйте нове у <a href="${ACCOUNT_URL}">Особистому кабінеті «Будуар»</a>.`,
        )
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const { error: bindError } = await supabase
        .from('phone_verification_tokens')
        .update({ telegram_user_id: from.id, telegram_chat_id: chatId })
        .eq('id', tokRow.id)

      if (bindError) throw bindError

      await sendTelegramMessage(
        botToken,
        chatId,
        'Вітаємо в «Будуар»! Натисніть кнопку нижче, щоб поділитися своїм номером телефону та прив’язати дисконтну картку.',
        {
          keyboard: [[{ text: '📱 Поділитися номером телефону', request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      )

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    // Branch 2: contact shared
    if (message.contact) {
      const contact = message.contact
      if (typeof contact.user_id !== 'number' || contact.user_id !== from.id) {
        await sendTelegramMessage(
          botToken,
          chatId,
          'Будь ласка, поділіться саме власним номером телефону за допомогою кнопки «Поділитися номером телефону».',
        )
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const nowIso = new Date().toISOString()
      const { data: tokData, error: tokError } = await supabase
        .from('phone_verification_tokens')
        .select('id, token')
        .eq('telegram_user_id', from.id)
        .is('used_at', null)
        .gt('expires_at', nowIso)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (tokError) throw tokError
      const tokRow = tokData as VerificationTokenRow | null

      if (!tokRow) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `Активний запит на підтвердження не знайдено. Натисніть «Підтвердити в Telegram» у <a href="${ACCOUNT_URL}">Особистому кабінеті «Будуар»</a>.`,
          { remove_keyboard: true },
        )
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const { data: rpcData, error: rpcError } = await supabase.rpc(
        'complete_telegram_phone_verification',
        {
          p_token: tokRow.token,
          p_telegram_user_id: from.id,
          p_phone_number: contact.phone_number,
          p_telegram_username: from.username ?? null,
        },
      )

      if (rpcError) throw rpcError
      const result = (rpcData ?? {}) as CompleteVerificationResult

      let replyText = `Не вдалося підтвердити номер. Спробуйте ще раз у <a href="${ACCOUNT_URL}">Особистому кабінеті «Будуар»</a>.`

      if (result.status === 'linked_1c') {
        const discount = Number(result.discount_percent ?? 0)
        const discountLine = discount > 0
          ? ` Ваша персональна знижка: <b>${discount}%</b>.`
          : ''
        replyText = `✅ Номер телефону підтверджено та прив’язано до вашої дисконтної картки «Будуар».${discountLine}\n\nПоверніться у <a href="${ACCOUNT_URL}">Особистий кабінет «Будуар»</a>, щоб переглянути свої бонуси та історію покупок.`
      } else if (result.status === 'verified_only') {
        replyText = `✅ Номер телефону успішно підтверджено!\n\nПоверніться у <a href="${ACCOUNT_URL}">Особистий кабінет «Будуар»</a>.`
      } else if (result.status === 'already_claimed_by_other') {
        replyText = `⚠️ Дисконтна картка з цим номером уже прив’язана до іншого акаунта. Якщо це ваш номер, зверніться до нашої підтримки.`
      } else if (result.status === 'invalid_phone') {
        replyText = `Не вдалося розпізнати український номер телефону. Будь ласка, спробуйте ще раз у <a href="${ACCOUNT_URL}">Особистому кабінеті «Будуар»</a>.`
      } else if (result.status === 'invalid_token') {
        replyText = `Посилання для підтвердження вже використане або прострочене. Згенеруйте нове у <a href="${ACCOUNT_URL}">Особистому кабінеті «Будуар»</a>.`
      }

      await sendTelegramMessage(botToken, chatId, replyText, { remove_keyboard: true })
    }
  } catch (err: unknown) {
    console.error('telegram-webhook processing error:', err)
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
