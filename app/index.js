import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Stack } from 'expo-router';
import { Accelerometer } from 'expo-sensors';
import * as Speech from 'expo-speech';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { auth } from '../firebaseConfig';

const DB_BASE_URL = process.env.EXPO_PUBLIC_DB_BASE_URL;
const MAPPLS_KEY = process.env.EXPO_PUBLIC_MAPPLS_KEY;
const LOCATION_TASK_NAME = 'background-location-task';

// --- 🎙️ BULLETPROOF DISTANCE MATH ---
function getDistanceFromLatLonInKm(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return 99999;
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// --- 👻 THE VOICE ENGINE ---
TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  try {
    if (error || !data) return;
    const { locations } = data;
    if (!locations?.length) return;
    const userLoc = locations[0].coords;

    if (userLoc.latitude == null || userLoc.longitude == null) return;

    // Retrieve the LATEST data (Always fresh from AsyncStorage)
    const stored = await AsyncStorage.getItem('allPotholes');
    if (!stored) return;

    const potholes = JSON.parse(stored);

    // Stop if there are no potholes or list is empty
    if (potholes.length === 0) return;

    const now = Date.now();

    for (let p of potholes) {
      // 🚨 REAL-TIME CHECK: If status is 'resolved', SKIP IT immediately
      if (p.status === 'resolved') continue;

      // 🚨 CONSISTENCY FIX: STRICTLY USING 'lng'
      const pLat = p?.location?.lat;
      const pLon = p?.location?.lng;

      if (pLat == null || pLon == null) continue;

      const distanceMeters = getDistanceFromLatLonInKm(userLoc.latitude, userLoc.longitude, pLat, pLon) * 1000;

      const uniqueId = p.id || `${pLat.toFixed(5)}_${pLon.toFixed(5)}`;
      const cooldownKey = `lastWarn_${uniqueId}`;
      const lastWarn = parseInt(await AsyncStorage.getItem(cooldownKey) || "0");

      if (distanceMeters <= 250 && now - lastWarn > 5000) {
        const message = distanceMeters < 30 ? "Immediate pothole hazard." : "Caution. Pothole detected ahead.";
        await Speech.speak(message);
        await AsyncStorage.setItem(cooldownKey, now.toString());
      }
    }
  } catch (err) { console.log("Voice bg error:", err); }
});

export default function App() {
  const [currentTab, setCurrentTab] = useState('report');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [myScore, setMyScore] = useState(0);
  const [myRank, setMyRank] = useState("Verified Citizen");
  const [myReports, setMyReports] = useState([]);
  const [allPotholes, setAllPotholes] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [currentLoc, setCurrentLoc] = useState(null);
  const webViewRef = useRef(null);

  const [accelData, setAccelData] = useState({ x: 0, y: 0, z: 0 });
  const [speed, setSpeed] = useState(0);
  const [photoUri, setPhotoUri] = useState(null);

  useEffect(() => {
    fetchData(false);
    startRadar();
    startSensors();
    Speech.speak("Road Lens active.");

    // 🚨 REAL-TIME MAGIC: Auto-refresh data every 5 seconds
    const interval = setInterval(() => {
      console.log("🔄 Silent Refresh: Checking for fixed potholes...");
      fetchData(true);
    }, 5000);

    return () => clearInterval(interval); // Cleanup on exit
  }, []);

  // Sync fresh data to AsyncStorage so the Background Task sees it immediately
  useEffect(() => {
    AsyncStorage.setItem('allPotholes', JSON.stringify(allPotholes));
  }, [allPotholes]);

  const onWebViewMessage = (event) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'NAVIGATE') {
        const url = `google.navigation:q=${data.lat},${data.lon}`;
        Linking.openURL(url).catch(() => Linking.openURL(`http://googleusercontent.com/maps.google.com/maps?q=${data.lat},${data.lon}`));
      }
    } catch (e) { console.log("Nav Error", e); }
  };

  const startSensors = () => {
    Accelerometer.setUpdateInterval(100);
    Accelerometer.addListener(data => setAccelData(data));
  };

  const startRadar = async () => {
    let { status: fgStatus } = await Location.requestForegroundPermissionsAsync();
    if (fgStatus !== 'granted') return;
    let { status: bgStatus } = await Location.requestBackgroundPermissionsAsync();

    if (bgStatus === 'granted') {
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
        accuracy: Location.Accuracy.High,
        distanceInterval: 10,
        timeInterval: 2000,
        showsBackgroundLocationIndicator: true,
        foregroundService: { notificationTitle: "RoadLens Active", notificationBody: "Scanning for road hazards..." },
      });
    }

    await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 1 }, (loc) => {
      setCurrentLoc(loc.coords);
      setSpeed(loc.coords.speed || 0);
      if (webViewRef.current && currentTab === 'radar') {
        webViewRef.current.injectJavaScript(`if(window.updatePosition) updatePosition(${loc.coords.latitude}, ${loc.coords.longitude});`);
      }
    });
  };

  const handleReport = async () => {
    if (!currentLoc) return Alert.alert("Wait", "Acquiring GPS");
    setLoading(true);
    const locality = await AsyncStorage.getItem('userLocality') || "Unknown Area";
    const userName = auth.currentUser?.displayName || "Citizen";

    try {
      const hasImg = photoUri !== null;

      const reportData = {
        device_id: userName,
        locality,
        timestamp: Date.now(),
        status: 'open',
        location: { lat: currentLoc.latitude, lng: currentLoc.longitude }, // Strict lng
        verified: hasImg,
        severity: (Math.abs(accelData.z) > 1.3 || hasImg) ? "High" : "Medium",
        speed_at_impact: Math.floor(speed * 3.6),
        has_image: hasImg,
        source: "App",
        hit_count: 1,
        raw_data: { accel_z: Math.abs(accelData.z).toFixed(2) }
      };

      await fetch(`${DB_BASE_URL}.json`, { method: 'POST', body: JSON.stringify(reportData) });
      setPhotoUri(null);
      fetchData(true); // Instant refresh after upload
      setStatus("Report Logged!");
    } catch (e) { Alert.alert("Upload Failed"); }
    finally { setLoading(false); setTimeout(() => setStatus("Ready"), 2000); }
  };

  const fetchData = async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await fetch(`${DB_BASE_URL}.json`);
      const data = await res.json();

      const list = data ? Object.keys(data).map(k => ({ id: k, ...data[k] })) : [];

      setAllPotholes(list);

      const name = auth.currentUser?.displayName || "Citizen";
      const myData = list.filter(i => i.device_id === name).sort((a, b) => b.timestamp - a.timestamp);
      setMyReports(myData);

      let s = 0; myData.forEach(r => { if (r.status === 'resolved') s += 100; else if (r.verified) s += 50; });
      setMyScore(s);
      setMyRank(s >= 500 ? "Elite Guardian" : "Verified Citizen");

      const userScores = {};
      list.forEach(r => { const u = r.device_id || "Anon"; userScores[u] = (userScores[u] || 0) + (r.status === 'resolved' ? 100 : (r.verified ? 50 : 0)); });
      const lb = Object.keys(userScores).map(u => ({ name: u, score: userScores[u] })).filter(u => u.score > 0).sort((a, b) => b.score - a.score);
      setLeaderboard(lb.slice(0, 10));

    } catch (e) {
      console.log("Fetch error", e);
    } finally { setRefreshing(false); }
  };

  const getMapplsHTML = () => {
    // 🚨 Strict 'lng' check for map markers
    const markers = JSON.stringify(allPotholes.map(p => ({
      lat: p.location?.lat,
      lon: p.location?.lng, // Consistent mapping
      color: p.status === 'resolved' ? '#22c55e' : '#ef4444'
    })).filter(m => m.lat && m.lon));

    return `
      <!DOCTYPE html><html><head>
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <script src="https://apis.mapmyindia.com/advancedmaps/v1/${MAPPLS_KEY}/map_load?v=1.5"></script>
      <style>body,html,#map{width:100%;height:100%;margin:0;padding:0;}</style></head>
      <body><div id="map"></div><script>
        var map = new MapmyIndia.Map('map', { center: [${currentLoc?.latitude || 15.2993}, ${currentLoc?.longitude || 74.1240}], zoom: 18 });
        var data = ${markers};
        data.forEach(m => {
             var el = document.createElement('div');
             el.style.width='16px'; el.style.height='16px'; el.style.background=m.color; el.style.borderRadius='50%'; el.style.border='2px solid white';
             var mk = new L.Marker([m.lat, m.lon], { icon: L.divIcon({ html: el.outerHTML }) }).addTo(map);
             mk.on('click', () => window.ReactNativeWebView.postMessage(JSON.stringify({type:'NAVIGATE', lat:m.lat, lon:m.lon})));
        });
        
        if(${currentLoc ? 'true' : 'false'}) {
            var uMk = new L.Marker([${currentLoc?.latitude}, ${currentLoc?.longitude}], {icon: L.divIcon({html:'<div style="width:14px;height:14px;background:#3b82f6;border-radius:50%;border:2px solid white;"></div>'})}).addTo(map);
            window.updatePosition = (la, lo) => uMk.setLatLng([la, lo]);
        }
      </script></body></html>
    `;
  };

  return (
    <SafeAreaView style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <View><Text style={styles.headerTitle}>RoadLens</Text><Text style={styles.subHeader}>{auth.currentUser?.displayName}</Text></View>
        <View style={styles.headerRight}>
          <View style={styles.scoreBoard}><Text style={styles.scoreText}>{myScore}</Text><Text style={styles.rankText}>{myRank}</Text></View>
          <TouchableOpacity style={styles.logoutBtn} onPress={() => auth.signOut()}><Text style={{ color: 'white', fontWeight: 'bold', fontSize: 12 }}>Logout</Text></TouchableOpacity>
        </View>
      </View>

      <View style={styles.content}>
        {currentTab === 'report' && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Report Hazard</Text>
            <View style={styles.sensorDebug}>
              <Text style={styles.sensorText}>X:{accelData.x.toFixed(1)} Y:{accelData.y.toFixed(1)} Z:{accelData.z.toFixed(1)}</Text>
              <Text style={[styles.sensorText, { color: 'yellow' }]}>Speed: {Math.floor(speed * 3.6)} km/h</Text>
            </View>

            <View style={{ width: '100%', marginBottom: 15 }}>
              {!currentLoc && (
                <Text style={{ color: 'orange', fontSize: 10, textAlign: 'center', marginBottom: 5 }}>
                  ⚠️ GPS Searching... (Using Fake Loc for Demo)
                </Text>
              )}

              <TouchableOpacity
                onPress={async () => {
                  fetchData(true);

                  // Use real GPS if locked, otherwise use default Goa coords
                  const lat = currentLoc?.latitude || 15.2993;
                  const lng = currentLoc?.longitude || 74.1240;

                  const testPoint = [{ id: 'test_voice', status: 'open', location: { lat: lat, lng: lng } }];
                  await AsyncStorage.setItem('allPotholes', JSON.stringify(testPoint));
                  Speech.speak("Test Mode. Pothole created at your location.");
                }}
                style={[styles.debugBtn, { backgroundColor: currentLoc ? '#1d4ed8' : '#334155' }]}
              >
                <Text style={{ color: 'white', fontWeight: 'bold' }}>
                  {currentLoc ? "🛠️ VOICE TEST" : "🛠️ FORCE VOICE TEST (NO GPS)"}
                </Text>
              </TouchableOpacity>
            </View>

            {photoUri ? <Image source={{ uri: photoUri }} style={styles.photoPreview} /> :
              <TouchableOpacity style={styles.cameraBtn} onPress={async () => {
                const { status } = await ImagePicker.requestCameraPermissionsAsync();
                if (status === 'granted') {
                  let r = await ImagePicker.launchCameraAsync({ quality: 0.5 });
                  if (!r.canceled) setPhotoUri(r.assets[0].uri);
                }
              }}><Text style={styles.cameraBtnText}>ADD PHOTO</Text></TouchableOpacity>
            }
            <TouchableOpacity style={styles.reportBtn} onPress={handleReport} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>LOG POTHOLE</Text>}
            </TouchableOpacity>
          </View>
        )}

        {currentTab === 'radar' && (
          <View style={{ flex: 1 }}>{currentLoc ? <WebView ref={webViewRef} source={{ html: gepplsHTML() }} onMessage={onWebViewMessage} style={{ flex: 1 }} /> : <ActivityIndicator size="large" style={{ flex: 1 }} />}</View>
        )}

        {currentTab === 'list' && (
          <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={fetchData} />}>
            <Text style={styles.sectionTitle}>Leaderboard</Text>
            {/* ... Leaderboard code stays same ... */}

            <Text style={[styles.sectionTitle, { marginTop: 20 }]}>My History</Text>

            {myReports.length === 0 ? (
              <Text style={{ color: '#64748b', fontStyle: 'italic' }}>No reports yet.</Text>
            ) : (
              myReports.map(item => {
                // 🎨 DYNAMIC COLOR LOGIC
                let statusColor = '#ef4444'; // Default Red (Open)
                let statusText = 'OPEN';

                if (item.status === 'in_progress') {
                  statusColor = '#f59e0b'; // Yellow
                  statusText = '👷 TEAM DISPATCHED';
                } else if (item.status === 'resolved') {
                  statusColor = '#00ff88'; // Green
                  statusText = '✅ RESOLVED';
                }

                return (
                  <View key={item.id} style={[styles.listItem, { borderLeftColor: statusColor }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View>
                        <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 16 }}>
                          {item.locality || "Unknown Location"}
                        </Text>
                        <Text style={{ color: '#94a3b8', fontSize: 12, marginTop: 4 }}>
                          {new Date(item.timestamp).toLocaleDateString()}
                        </Text>
                      </View>

                      <View style={{
                        backgroundColor: statusColor + '20', // Add 20 for 12% opacity
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 4,
                        borderWidth: 1,
                        borderColor: statusColor
                      }}>
                        <Text style={{ color: statusColor, fontWeight: 'bold', fontSize: 10 }}>
                          {statusText}
                        </Text>
                      </View>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        )}
      </View>

      <View style={styles.tabBar}>
        {['report', 'radar', 'list'].map(t => (
          <TouchableOpacity key={t} style={styles.tabItem} onPress={() => setCurrentTab(t)}>
            <Text style={{ color: currentTab === t ? '#00ff88' : '#64748b', fontWeight: 'bold', fontSize: 12 }}>{t.toUpperCase()}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f172a' },
  header: { padding: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#1e293b' },
  headerTitle: { fontSize: 22, fontWeight: 'bold', color: '#00ff88' },
  headerRight: { flexDirection: 'row', alignItems: 'center' },
  subHeader: { color: '#94a3b8', fontSize: 12 },
  logoutBtn: { marginLeft: 12, padding: 6, backgroundColor: '#ef4444', borderRadius: 6 },
  scoreBoard: { alignItems: 'flex-end' },
  scoreText: { color: '#00ff88', fontSize: 18, fontWeight: 'bold' },
  rankText: { color: '#f59e0b', fontSize: 9, fontWeight: 'bold' },
  content: { flex: 1, padding: 15 },
  card: { backgroundColor: '#1e293b', padding: 20, borderRadius: 20, alignItems: 'center', borderWidth: 1, borderColor: '#334155' },
  cardTitle: { fontSize: 20, color: 'white', marginBottom: 15, fontWeight: 'bold' },
  sensorDebug: { backgroundColor: '#0f172a', padding: 10, borderRadius: 8, width: '100%', marginBottom: 15 },
  sensorText: { color: '#00ff88', fontSize: 11, fontFamily: 'monospace' },
  testBtn: { marginBottom: 15, padding: 10, borderWidth: 1, borderColor: '#00ff88', borderRadius: 10 },
  debugBtn: { backgroundColor: '#1d4ed8', padding: 15, borderRadius: 12, marginBottom: 20, width: '100%', alignItems: 'center' },
  cameraBtn: { backgroundColor: '#0ea5e9', padding: 14, borderRadius: 12, width: '100%', alignItems: 'center', marginBottom: 12 },
  cameraBtnText: { fontWeight: 'bold', color: 'white' },
  photoPreview: { width: 120, height: 90, borderRadius: 10, marginBottom: 15, borderWidth: 2, borderColor: '#00ff88' },
  reportBtn: { backgroundColor: '#ef4444', padding: 16, borderRadius: 12, width: '100%', alignItems: 'center' },
  btnText: { color: 'white', fontWeight: 'bold', fontSize: 16 },
  sectionTitle: { color: 'white', fontSize: 16, fontWeight: 'bold', marginBottom: 10 },
  lbCard: { backgroundColor: '#1e293b', borderRadius: 12, padding: 10 },
  lbRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#334155' },
  lbRank: { color: '#94a3b8', width: 30, fontSize: 12 },
  lbName: { color: 'white', flex: 1, fontSize: 14 },
  lbScore: { color: '#f59e0b', fontWeight: 'bold' },
  listItem: { backgroundColor: '#1e293b', padding: 15, borderRadius: 12, marginBottom: 10, borderLeftWidth: 4, borderLeftColor: '#00ff88' },
  tabBar: { flexDirection: 'row', height: 65, backgroundColor: '#1e293b', borderTopWidth: 1, borderTopColor: '#334155' },
  tabItem: { flex: 1, justifyContent: 'center', alignItems: 'center' }
});