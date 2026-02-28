import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile } from 'firebase/auth';
import React, { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { auth } from '../firebaseConfig';

export default function LoginScreen() {
    const router = useRouter();
    const [isSignUp, setIsSignUp] = useState(false);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [name, setName] = useState('');
    const [locality, setLocality] = useState('');
    const [loading, setLoading] = useState(false);

    const handleAuthAction = async () => {
        if (!email || !password || (isSignUp && (!name || !locality))) {
            Alert.alert("Required Fields", "Please fill in all details to proceed.");
            return;
        }

        setLoading(true);
        try {
            if (isSignUp) {
                const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password);
                // Save locality locally to include in reports later
                await AsyncStorage.setItem('userLocality', locality.trim());
                // Update Firebase Profile with the Name
                await updateProfile(userCredential.user, { displayName: name.trim() });
                Alert.alert("Success", "Registration complete. Please log in.");
                setIsSignUp(false);
            } else {
                await signInWithEmailAndPassword(auth, email.trim(), password);
            }
        } catch (error: any) {
            Alert.alert("Authentication Error", error.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <ScrollView contentContainerStyle={styles.container}>
            <Text style={styles.title}>RoadLens</Text>
            <Text style={styles.subtitle}>{isSignUp ? "Citizen Registration" : "Citizen Login"}</Text>

            <View style={styles.inputContainer}>
                {isSignUp && (
                    <>
                        <TextInput
                            placeholder="Full Name"
                            placeholderTextColor="#666"
                            value={name}
                            onChangeText={setName}
                            style={styles.input}
                        />
                        <TextInput
                            placeholder="Locality (e.g. Raia, South Goa)"
                            placeholderTextColor="#666"
                            value={locality}
                            onChangeText={setLocality}
                            style={styles.input}
                        />
                    </>
                )}
                <TextInput
                    placeholder="Email Address"
                    placeholderTextColor="#666"
                    value={email}
                    onChangeText={(text) => setEmail(text.replace(/\s/g, ''))}
                    style={styles.input}
                    autoCapitalize="none"
                    keyboardType="email-address"
                />
                <TextInput
                    placeholder="Password"
                    placeholderTextColor="#666"
                    value={password}
                    onChangeText={setPassword}
                    style={styles.input}
                    secureTextEntry
                />
            </View>

            {loading ? (
                <ActivityIndicator size="large" color="#00ff88" />
            ) : (
                <>
                    <TouchableOpacity style={styles.primaryButton} onPress={handleAuthAction}>
                        <Text style={styles.primaryButtonText}>{isSignUp ? "Register" : "Login"}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => setIsSignUp(!isSignUp)} style={styles.linkButton}>
                        <Text style={styles.linkText}>
                            {isSignUp ? "Already registered? " : "New user? "}
                            <Text style={styles.boldText}>{isSignUp ? "Login" : "Create Account"}</Text>
                        </Text>
                    </TouchableOpacity>
                </>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flexGrow: 1, justifyContent: 'center', padding: 30, backgroundColor: '#0f172a' },
    title: { fontSize: 32, fontWeight: 'bold', color: '#00ff88', textAlign: 'center' },
    subtitle: { fontSize: 16, color: '#94a3b8', textAlign: 'center', marginBottom: 40 },
    inputContainer: { marginBottom: 20 },
    input: {
        backgroundColor: '#1e293b', color: 'white', padding: 18, borderRadius: 12, marginBottom: 15,
        fontSize: 16, borderWidth: 1, borderColor: '#334155'
    },
    primaryButton: { backgroundColor: '#00ff88', padding: 18, borderRadius: 12, alignItems: 'center' },
    primaryButtonText: { color: '#0f172a', fontWeight: 'bold', fontSize: 16, textTransform: 'uppercase' },
    linkButton: { marginTop: 25, alignItems: 'center' },
    linkText: { color: '#94a3b8' },
    boldText: { color: '#00ff88', fontWeight: 'bold' }
});