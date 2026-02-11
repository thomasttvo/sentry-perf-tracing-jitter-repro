/**
 * Sentry enableAutoPerformanceTracing Jitter Reproduction
 *
 * enableAutoPerformanceTracing → SentryFramesTracker CADisplayLink causes frame drops
 *
 * Toggle perf tracing ON → kill & restart → pan fast on the screen
 * Frame intervals during gesture events are captured and displayed as a chart.
 * Jitter from SentryFramesTracker shows as red spikes.
 */

import React, {useEffect, useState, useCallback, useRef} from 'react';
import {
  StyleSheet,
  View,
  Text,
  Dimensions,
  Switch,
  Alert,
  ActivityIndicator,
  TouchableOpacity,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sentry from '@sentry/react-native';
import {Gesture, GestureDetector, GestureHandlerRootView} from 'react-native-gesture-handler';
import {runOnJS} from 'react-native-reanimated';

const PERF_TRACING_KEY = 'sentryPerfTracing';

const {width} = Dimensions.get('window');

const JITTER_THRESHOLD_MS = 20;
const TEST_DURATION_MS = 6000;

let sentryInitialized = false;

function initSentry(perfTracing: boolean) {
  if (sentryInitialized) return;
  sentryInitialized = true;
  Sentry.init({
    dsn: 'https://your-dsn@sentry.io/project', // Replace with real DSN to test
    enableAutoPerformanceTracing: perfTracing,
    tracesSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    replaysSessionSampleRate: 0,
  });
}

interface TestResults {
  deltas: number[];
  avgDelta: number;
  maxDelta: number;
  jitterCount: number;
  durationSec: number;
}

function ResultsChart({results}: {results: TestResults}) {
  const {deltas, avgDelta, maxDelta, jitterCount, durationSec} = results;
  const chartWidth = width - 40;
  const chartHeight = 120;
  const normalBarHeight = 10;

  const getBarHeight = (delta: number) => {
    if (delta <= 16) return normalBarHeight;
    const ratio = (delta - 16) / (Math.max(maxDelta, 50) - 16);
    return normalBarHeight + ratio * (chartHeight - normalBarHeight);
  };

  return (
    <View style={styles.chartSection}>
      <View style={styles.statsRow}>
        <Text style={styles.statLabel}>
          avg <Text style={styles.statValue}>{avgDelta}ms</Text>
        </Text>
        <Text style={styles.statLabel}>
          max <Text style={[styles.statValue, maxDelta > JITTER_THRESHOLD_MS && styles.statBad]}>
            {maxDelta}ms
          </Text>
        </Text>
        <Text style={styles.statLabel}>
          jitter <Text style={[styles.statValue, jitterCount > 0 && styles.statBad]}>
            {jitterCount}x
          </Text>
        </Text>
        <Text style={styles.statLabel}>
          {durationSec}s · {deltas.length} events
        </Text>
      </View>
      <View style={[styles.chartContainer, {height: chartHeight}]}>
        {deltas.map((delta, i) => {
          const isJitter = delta > JITTER_THRESHOLD_MS;
          if (!isJitter) return null;
          const h = getBarHeight(delta);
          return (
            <View
              key={i}
              style={{
                width: Math.max(4, chartWidth / deltas.length),
                height: Math.min(h, chartHeight),
                backgroundColor: '#ff6b6b',
                position: 'absolute',
                bottom: 0,
                left: (i / deltas.length) * chartWidth,
                zIndex: 1,
              }}
            />
          );
        })}
        <View style={styles.baselineFill} />
      </View>
      <View style={styles.chartLegend}>
        <View style={[styles.legendDot, {backgroundColor: 'rgba(105,219,124,0.4)'}]} />
        <Text style={styles.legendText}>normal (&lt;{JITTER_THRESHOLD_MS}ms)</Text>
        <View style={[styles.legendDot, {backgroundColor: '#ff6b6b'}]} />
        <Text style={styles.legendText}>jitter (&gt;{JITTER_THRESHOLD_MS}ms)</Text>
      </View>
    </View>
  );
}

function GestureArea({running, onTestComplete}: {
  running: boolean;
  onTestComplete: (deltas: number[]) => void;
}) {
  const deltasRef = useRef<number[]>([]);
  const lastTimeRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningRef = useRef(false);

  const pushDelta = useCallback((delta: number) => {
    if (runningRef.current) {
      deltasRef.current.push(delta);
    }
  }, []);

  const finishTest = useCallback(() => {
    runningRef.current = false;
    onTestComplete(deltasRef.current);
  }, [onTestComplete]);

  useEffect(() => {
    if (running) {
      deltasRef.current = [];
      lastTimeRef.current = 0;
      runningRef.current = true;
      timerRef.current = setTimeout(finishTest, TEST_DURATION_MS);
    } else {
      runningRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [running, finishTest]);

  const panGesture = Gesture.Pan()
    .onUpdate(() => {
      'worklet';
      const now = Date.now();
      if (lastTimeRef.current === 0) {
        lastTimeRef.current = now;
        return;
      }
      const delta = now - lastTimeRef.current;
      lastTimeRef.current = now;
      runOnJS(pushDelta)(delta);
    })
    .onEnd(() => {
      'worklet';
      lastTimeRef.current = 0;
    });

  return (
    <GestureDetector gesture={panGesture}>
      <View style={styles.gestureArea}>
        <Text style={styles.gestureHint}>
          {running ? 'Pan fast here!' : 'Press Start, then pan fast'}
        </Text>
        <Text style={styles.arrow}>{'<  >'}</Text>
      </View>
    </GestureDetector>
  );
}

function App() {
  const [loading, setLoading] = useState(true);
  const [perfOn, setPerfOn] = useState(false);
  const [running, setRunning] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [results, setResults] = useState<TestResults | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    (async () => {
      const perfVal = await AsyncStorage.getItem(PERF_TRACING_KEY);
      const perf = perfVal === 'true';
      setPerfOn(perf);
      initSentry(perf);
      setLoading(false);
    })();
  }, []);

  const togglePerf = useCallback(async (newValue: boolean) => {
    await AsyncStorage.setItem(PERF_TRACING_KEY, String(newValue));
    setPerfOn(newValue);
    Alert.alert(
      'Restart Required',
      'Kill and restart the app for changes to take effect.',
    );
  }, []);

  const onTestComplete = useCallback((deltas: number[]) => {
    setRunning(false);
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
    setCountdown(0);
    if (deltas.length > 0) {
      const sum = deltas.reduce((a, b) => a + b, 0);
      setResults({
        deltas,
        avgDelta: Math.round((sum / deltas.length) * 10) / 10,
        maxDelta: Math.round(Math.max(...deltas) * 10) / 10,
        jitterCount: deltas.filter(d => d > JITTER_THRESHOLD_MS).length,
        durationSec: Math.round(sum / 100) / 10,
      });
    }
  }, []);

  const startTest = useCallback(() => {
    setResults(null);
    setRunning(true);
    setCountdown(Math.ceil(TEST_DURATION_MS / 1000));
    countdownRef.current = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          if (countdownRef.current) {
            clearInterval(countdownRef.current);
            countdownRef.current = null;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  if (loading) {
    return (
      <GestureHandlerRootView style={{flex: 1}}>
        <View style={[styles.container, styles.center]}>
          <ActivityIndicator size="large" color="white" />
        </View>
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={{flex: 1}}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Sentry Perf Tracing Jitter</Text>
          <Text style={styles.instruction}>
            Toggle perf tracing → kill & restart → Start → pan fast
          </Text>
          <View style={styles.toggleRow}>
            <Text style={[styles.toggleLabel, perfOn && styles.toggleLabelOn]}>
              enableAutoPerformanceTracing: {perfOn ? 'ON' : 'OFF'}
            </Text>
            <Switch value={perfOn} onValueChange={togglePerf} />
          </View>
          <TouchableOpacity
            style={[styles.runButton, running && styles.runButtonActive]}
            onPress={running ? undefined : startTest}
            disabled={running}>
            <Text style={styles.runButtonText}>
              {running ? `Pan now! ${countdown}s` : 'Start (6s)'}
            </Text>
          </TouchableOpacity>
        </View>
        {results && <ResultsChart results={results} />}
        <GestureArea running={running} onTestComplete={onTestComplete} />
      </View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a1a',
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    paddingTop: 60,
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: 'white',
  },
  instruction: {
    fontSize: 13,
    color: '#888',
    marginTop: 4,
    marginBottom: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  toggleLabel: {
    fontSize: 13,
    color: '#69db7c',
    flex: 1,
    marginRight: 12,
  },
  toggleLabelOn: {
    color: '#ff6b6b',
  },
  runButton: {
    backgroundColor: '#2ecc71',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  runButtonActive: {
    backgroundColor: '#e67e22',
  },
  runButtonText: {
    color: 'white',
    fontSize: 18,
    fontWeight: '700',
  },
  chartSection: {
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 6,
  },
  statLabel: {
    fontSize: 12,
    color: '#888',
  },
  statValue: {
    color: '#69db7c',
    fontWeight: 'bold',
    fontVariant: ['tabular-nums'],
  },
  statBad: {
    color: '#ff6b6b',
  },
  chartContainer: {
    backgroundColor: '#111',
    borderRadius: 6,
    overflow: 'hidden',
    position: 'relative',
  },
  baselineFill: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 10,
    backgroundColor: 'rgba(105, 219, 124, 0.4)',
    borderRadius: 2,
  },
  chartLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: 8,
  },
  legendText: {
    fontSize: 10,
    color: '#666',
  },
  gestureArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#222',
    margin: 20,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#333',
    borderStyle: 'dashed',
  },
  gestureHint: {
    fontSize: 16,
    color: '#666',
    marginBottom: 8,
  },
  arrow: {
    fontSize: 32,
    color: '#444',
  },
});

export default App;
