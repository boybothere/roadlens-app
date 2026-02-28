import { Stack, useRouter, useSegments } from 'expo-router';
import { onAuthStateChanged, User } from 'firebase/auth';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { auth } from '../firebaseConfig';

export default function RootLayout() {
    const router = useRouter();
    const segments = useSegments();
    const [initializing, setInitializing] = useState(true);
    const [user, setUser] = useState<User | null>(null);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
            setUser(currentUser);
            if (initializing) setInitializing(false);
        });
        return unsubscribe;
    }, []);

    useEffect(() => {
        if (initializing) return;

        // fix: strict type checking workaround
        // We add "as string" to tell TypeScript to stop complaining
        const inAuthGroup = (segments[0] as string) === 'login';

        if (user && inAuthGroup) {
            // User is logged in, send them to map
            router.replace('/');
        } else if (!user && !inAuthGroup) {
            // User is NOT logged in, send them to login
            // We use 'as any' to silence the TypeScript error
            router.replace('/login' as any);
        }
    }, [user, initializing, segments]);

    // Show a loading spinner while checking login status
    if (initializing) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#121212' }}>
                <ActivityIndicator size="large" color="#FFD700" />
            </View>
        );
    }

    return (
        <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="login" />
        </Stack>
    );
}