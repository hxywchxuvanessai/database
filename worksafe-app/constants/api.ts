import Constants from 'expo-constants';

const devHost = Constants.expoConfig?.hostUri?.split(':')[0] || '192.168.1.102';

export const CROW_API_URL = `http://${devHost}:8080`;
export const AI_API_URL = `http://${devHost}:8000`;
