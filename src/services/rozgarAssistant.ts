import { getFunctions, httpsCallable } from 'firebase/functions';
import { getFirebaseApp } from './firebaseAuth';

export type AssistantChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

type AssistantRequest = {
  message: string;
  history: AssistantChatMessage[];
  language: 'en' | 'hi' | 'mr';
};

type AssistantResponse = {
  reply: string;
};

export async function askRozgarAssistant(
  message: string,
  history: AssistantChatMessage[],
  language: AssistantRequest['language'],
): Promise<string> {
  const app = getFirebaseApp();
  if (!app) throw new Error('Firebase is not configured.');

  const chat = httpsCallable<AssistantRequest, AssistantResponse>(
    getFunctions(app, 'asia-south1'),
    'chatWithRozgarAssistant',
  );
  const response = await chat({ message, history, language });
  return response.data.reply;
}
