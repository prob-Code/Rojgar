import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Bot, Mic, Send, Sparkles, UserRound } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { BodyText, Card, Input, Page } from '../components/ui';
import { fetchAiSessions, sendAiMessage } from '../services/api';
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
    setMessages((current) => [...current, { id: optimisticUserId, from: 'user', text: trimmed }]);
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

  return (
    <Page contentStyle={styles.page}>
      <Card style={styles.introCard}>
        <View style={styles.botIcon}><Sparkles size={22} color={colors.primary} /></View>
        <View style={{ flex: 1, gap: 3 }}><Text style={styles.title}>{t('assistant.title')}</Text><BodyText>{t('assistant.subtitle')}</BodyText></View>
        <View style={styles.onlineDot} />
      </Card>
      <View style={styles.promptRow}>
        <Pressable onPress={() => { void send(t('assistant.suggestion')); }} style={styles.promptChip}><Text style={styles.promptText}>{t('assistant.suggestion')}</Text></Pressable>
      </View>
      <View style={styles.chat}>
        {messages.map((message) => (
          <View key={message.id} style={[styles.messageRow, message.from === 'user' && styles.userRow]}>
            {message.from === 'assistant' ? <View style={styles.avatar}><Bot size={16} color={colors.primary} /></View> : null}
            <View style={[styles.bubble, message.from === 'user' ? styles.userBubble : styles.assistantBubble]}>
              <Text style={[styles.messageText, message.from === 'user' && styles.userMessageText]}>{message.text}</Text>
            </View>
            {message.from === 'user' ? <View style={[styles.avatar, styles.userAvatar]}><UserRound size={16} color={colors.primaryDark} /></View> : null}
          </View>
        ))}
      </View>
      <Card style={styles.composer}>
        <View style={{ flex: 1 }}>
          <Input
            value={draft}
            onChangeText={setDraft}
            placeholder={t('assistant.prompt')}
            returnKeyType="send"
            onSubmitEditing={() => { void send(draft); }}
            style={styles.composerInput}
          />
        </View>
        <Pressable onPress={() => Alert.alert(t('assistant.title'), t('assistant.voiceSample'))} style={styles.voiceButton}><Mic size={18} color={colors.primary} /></Pressable>
        <Pressable onPress={() => { void send(draft); }} disabled={busy} style={styles.sendButton}><Send size={17} color="#fff" /></Pressable>
      </Card>
      <Text style={styles.disclaimer}>Connected to Firestore AI sessions</Text>
    </Page>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, gap: 14 },
  introCard: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  botIcon: { width: 43, height: 43, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  onlineDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.success },
  promptRow: { flexDirection: 'row' },
  promptChip: { maxWidth: '90%', backgroundColor: colors.accent, borderRadius: 14, borderBottomLeftRadius: 4, paddingVertical: 10, paddingHorizontal: 12 },
  promptText: { color: colors.primaryDark, fontSize: 12, fontWeight: '600' },
  chat: { gap: 14, flex: 1 },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  userRow: { justifyContent: 'flex-end' },
  avatar: { width: 28, height: 28, borderRadius: 10, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  userAvatar: { backgroundColor: '#E8EEF0' },
  bubble: { maxWidth: '80%', paddingHorizontal: 13, paddingVertical: 10, borderRadius: 15 },
  assistantBubble: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 4 },
  userBubble: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
  messageText: { color: colors.ink, fontSize: 13, lineHeight: 19 },
  userMessageText: { color: '#fff' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 7, padding: 8 },
  composerInput: { flex: 1, minHeight: 40, borderWidth: 0, paddingHorizontal: 6 },
  voiceButton: { width: 39, height: 39, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  sendButton: { width: 39, height: 39, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  disclaimer: { color: colors.secondary, fontSize: 10, textAlign: 'center' },
});
