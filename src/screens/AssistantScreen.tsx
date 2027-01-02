// @ts-ignore -- React is supplied by the React Native runtime and installed project dependencies.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Bot, Mic, Send, Sparkles, UserRound } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
// @ts-ignore -- UI components are bundled as TSX; Metro supplies the JSX runtime.
import { BodyText, Card, Input, Page } from '../components/ui';
import { fetchAiSessions, sendAiMessage } from '../services/api';
// @ts-ignore -- AppContext is a bundled TSX module resolved by the app runtime.
import { useAppState } from '../state/AppContext';
import { colors } from '../theme';

type Message = { id: string; from: 'assistant' | 'user'; text: string };

export function AssistantScreen() {
  const { t } = useTranslation();
  const { authUid } = useAppState();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    { id: 'welcome', from: 'assistant', text: t('assistant.greeting') },
  ]);

  useEffect(() => {
    if (!authUid) return;
    let active = true;
    void fetchAiSessions()
      .then((sessions) => {
        if (!active || !sessions.length) return;
        const latest = sessions[0];
        setSessionId(latest._id);
        if (latest.messages?.length) {
          setMessages(
            latest.messages.map((m, idx) => ({
              id: `${latest._id}-${idx}`,
              from: m.role === 'user' ? 'user' : 'assistant',
              text: m.content,
            })),
          );
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [authUid]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    const optimisticUserId = `user-${Date.now()}`;
    setMessages((current: Message[]) => [...current, { id: optimisticUserId, from: 'user', text: trimmed }]);
    setDraft('');
    setBusy(true);

    try {
      const updatedSession = await sendAiMessage({ sessionId, message: trimmed });
      setSessionId(updatedSession._id);
      setMessages(
        updatedSession.messages.map((m, idx) => ({
          id: `${updatedSession._id}-${idx}`,
          from: m.role === 'user' ? 'user' : 'assistant',
          text: m.content,
        })),
      );
    } catch (err) {
      setMessages((current) => [
        ...current,
        {
          id: `err-${Date.now()}`,
          from: 'assistant',
          text: err instanceof Error ? err.message : t('common.error'),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return React.createElement(Page, {
    contentStyle: styles.page,
    children: React.createElement(
      React.Fragment,
      null,
      React.createElement(Card, {
        style: styles.introCard,
        children: React.createElement(
          React.Fragment,
          null,
          React.createElement(View, { style: styles.botIcon }, React.createElement(Sparkles, { size: 22, color: colors.primary })),
          React.createElement(
            View,
            { style: { flex: 1, gap: 3 } },
            React.createElement(Text, { style: styles.title }, t('assistant.title')),
            React.createElement(BodyText, null, t('assistant.subtitle')),
          ),
          React.createElement(View, { style: styles.onlineDot }),
        ),
      }),
      React.createElement(
        View,
        { style: styles.promptRow },
        React.createElement(
          Pressable,
          { onPress: () => { void send(t('assistant.suggestion')); }, style: styles.promptChip },
          React.createElement(Text, { style: styles.promptText }, t('assistant.suggestion')),
        ),
      ),
      React.createElement(
        ScrollView,
        { style: styles.chat, contentContainerStyle: styles.messageList, keyboardShouldPersistTaps: 'handled' },
        ...messages.map((message) => React.createElement(
          View,
          { key: message.id, style: [styles.messageRow, message.from === 'user' && styles.userRow] },
          message.from === 'assistant'
            ? React.createElement(View, { style: styles.avatar }, React.createElement(Bot, { size: 16, color: colors.primary }))
            : null,
          React.createElement(
            View,
            { style: [styles.bubble, message.from === 'user' ? styles.userBubble : styles.assistantBubble] },
            React.createElement(
              Text,
              { style: [styles.messageText, message.from === 'user' && styles.userMessageText] },
              message.text,
            ),
          ),
          message.from === 'user'
            ? React.createElement(View, { style: [styles.avatar, styles.userAvatar] }, React.createElement(UserRound, { size: 16, color: colors.primaryDark }))
            : null,
        )),
        busy ? React.createElement(Text, { style: styles.thinkingText }, t('assistant.thinking')) : null,
      ),
      React.createElement(Card, {
        style: styles.composer,
        children: React.createElement(
          React.Fragment,
          null,
          React.createElement(
            View,
            { style: { flex: 1 } },
            React.createElement(Input, {
              value: draft,
              onChangeText: setDraft,
              placeholder: t('assistant.prompt'),
              returnKeyType: 'send',
              onSubmitEditing: () => { void send(draft); },
              editable: !busy,
              style: styles.composerInput,
            }),
          ),
          React.createElement(
            Pressable,
            { onPress: () => Alert.alert(t('assistant.title'), t('assistant.voiceUnavailable')), style: styles.voiceButton },
            React.createElement(Mic, { size: 18, color: colors.primary }),
          ),
          React.createElement(
            Pressable,
            {
              disabled: busy || !draft.trim(),
              onPress: () => { void send(draft); },
              style: [styles.sendButton, (busy || !draft.trim()) && styles.disabledButton],
            },
            busy
              ? React.createElement(ActivityIndicator, { size: 'small', color: '#fff' })
              : React.createElement(Send, { size: 17, color: '#fff' }),
          ),
        ),
      }),
      React.createElement(Text, { style: styles.disclaimer }, t('assistant.disclaimer')),
    ),
  });
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, gap: 14 },
  introCard: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  botIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  onlineDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.success },
  promptRow: { flexDirection: 'row' },
  promptChip: { maxWidth: '90%', minHeight: 44, justifyContent: 'center', backgroundColor: colors.accent, borderWidth: 1, borderColor: '#D5EDE1', borderRadius: 18, borderBottomLeftRadius: 6, paddingVertical: 11, paddingHorizontal: 14 },
  promptText: { color: colors.primaryDark, fontSize: 12, fontWeight: '600' },
  chat: { flex: 1 },
  messageList: { gap: 14, paddingBottom: 8 },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  userRow: { justifyContent: 'flex-end' },
  avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  userAvatar: { backgroundColor: '#E8EEF0' },
  bubble: { maxWidth: '80%', paddingHorizontal: 14, paddingVertical: 11, borderRadius: 19 },
  assistantBubble: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 6 },
  userBubble: { backgroundColor: colors.primary, borderBottomRightRadius: 6 },
  messageText: { color: colors.ink, fontSize: 13, lineHeight: 19 },
  userMessageText: { color: '#fff' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 24 },
  composerInput: { flex: 1, minHeight: 44, fontSize: 15, borderWidth: 0, paddingHorizontal: 6 },
  voiceButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  disabledButton: { opacity: 0.6 },
  thinkingText: { color: colors.secondaryText, fontSize: 12, paddingLeft: 35 },
  disclaimer: { color: colors.secondaryText, fontSize: 12, textAlign: 'center' },
});
