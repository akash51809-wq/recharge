import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ICE_THEME } from '../theme/iceTheme';
import {
  loginMobileUser,
  saveServerUrl,
  sendUserWhatsappOtp,
  verifyUserWhatsappOtp,
  type MobileUser,
} from '../services/apiClient';

interface LoginScreenProps {
  serverUrl: string;
  onServerUrlChange: (nextUrl: string) => void;
  onLoginSuccess: (payload: { token: string; user?: MobileUser }) => void;
}

export function LoginScreen({
  serverUrl,
  onServerUrlChange,
  onLoginSuccess,
}: LoginScreenProps) {
  const [authMode, setAuthMode] = useState<'signup_otp' | 'api_login'>('signup_otp');
  const [signupMobile, setSignupMobile] = useState('');
  const [signupOtp, setSignupOtp] = useState('');
  const [otpSentForMobile, setOtpSentForMobile] = useState<string | null>(null);
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [requireOtp, setRequireOtp] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [draftServerUrl, setDraftServerUrl] = useState(serverUrl);

  async function triggerMobileOtpSend(rawMobile: string, force = false) {
    const digits = rawMobile.replace(/\D/g, '').slice(0, 10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      if (force) setErrorMessage('Please enter a valid 10-digit WhatsApp mobile number.');
      return;
    }
    if (isSubmitting || (!force && otpSentForMobile === digits)) return;

    setErrorMessage(null);
    setStatusMessage('Sending OTP on WhatsApp...');
    setIsSubmitting(true);
    try {
      const res = await sendUserWhatsappOtp({ baseUrl: serverUrl, mobile: digits });
      setOtpSentForMobile(digits);
      setStatusMessage(res.message);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send WhatsApp OTP.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function triggerMobileOtpVerify(rawMobile: string, rawOtp: string) {
    const digits = rawMobile.replace(/\D/g, '').slice(0, 10);
    const cleanOtp = rawOtp.replace(/\D/g, '').slice(0, 6);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      setErrorMessage('Please enter a valid 10-digit WhatsApp mobile number.');
      return;
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage('Please enter the 6-digit WhatsApp OTP.');
      return;
    }
    if (isSubmitting) return;

    setErrorMessage(null);
    setStatusMessage(null);
    setIsSubmitting(true);
    try {
      const result = await verifyUserWhatsappOtp({
        baseUrl: serverUrl,
        mobile: digits,
        otp: cleanOtp,
      });
      onLoginSuccess({ token: result.token, user: result.user });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSaveServerUrl() {
    setErrorMessage(null);
    try {
      const saved = await saveServerUrl(draftServerUrl);
      onServerUrlChange(saved);
      setShowServerConfig(false);
      setStatusMessage(`Connected endpoint updated to ${saved}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Invalid server URL.');
    }
  }

  async function handleSignIn() {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!userId.trim()) {
      setErrorMessage('Please enter your User ID or registered 10-digit mobile number.');
      return;
    }
    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }
    if (requireOtp && !otp.trim()) {
      setErrorMessage('Please enter the 6-digit OTP sent to your registered channels.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await loginMobileUser({
        baseUrl: serverUrl,
        userId,
        password,
        otp: requireOtp ? otp : undefined,
      });

      if (result.requireOtp) {
        setRequireOtp(true);
        setStatusMessage(result.message);
        return;
      }

      if (result.token) {
        onLoginSuccess({ token: result.token, user: result.user });
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to reach Easy Recharge server. Check Server URL or network.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <LinearGradient
      colors={['#DFF0FF', '#EFF7FF', '#E4EFFF']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.gradientBg}
    >
      {/* Decorative soft frosted orbs */}
      <View style={styles.orbTopRight} />
      <View style={styles.orbBottomLeft} />

      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Top Brand Emblem matching Dashboard */}
            <View style={styles.brandRow}>
              <LinearGradient
                colors={['#38BDF8', '#2563EB', '#1D4ED8']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.ersBadge}
              >
                <Text style={styles.ersBadgeText}>ERS</Text>
              </LinearGradient>
              <View>
                <Text style={styles.brandTitle}>Easy Recharge Solution</Text>
                <Text style={styles.brandSubtitle}>B2B TELECOM & BILL PAY SUITE</Text>
              </View>
            </View>

            {/* 3D Frosted Highlight Pill Strip */}
            <View style={styles.highlightBanner}>
              <LinearGradient
                colors={['#2563EB', '#3B82F6', '#0EA5E9']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.highlightGradient}
              >
                <View style={styles.highlightIconWrap}>
                  <MaterialCommunityIcons name="lightning-bolt" size={24} color="#FDE047" />
                </View>
                <View style={styles.highlightTextCol}>
                  <Text style={styles.highlightTitle}>Instant Recharge & Wallet</Text>
                  <Text style={styles.highlightSub}>
                    Fast settlement, live tracking & secure 24x7 API routing
                  </Text>
                </View>
              </LinearGradient>
            </View>

            {/* Main Frosted Glass Login Card */}
            <View style={styles.glassCard}>
              <View style={styles.cardHeaderRow}>
                <View>
                  <Text style={styles.welcomeHeading}>Partner Sign In 👋</Text>
                  <Text style={styles.welcomeSub}>
                    Access your wallet, recharge & commissions
                  </Text>
                </View>
                <View style={styles.secureTag}>
                  <Ionicons name="shield-checkmark" size={14} color={ICE_THEME.colors.green} />
                  <Text style={styles.secureTagText}>TLS</Text>
                </View>
              </View>

              {errorMessage ? (
                <View style={styles.errorBox}>
                  <Ionicons name="alert-circle" size={18} color={ICE_THEME.colors.redDark} />
                  <Text style={styles.errorText}>{errorMessage}</Text>
                </View>
              ) : null}

              {statusMessage ? (
                <View style={styles.infoBox}>
                  <Ionicons name="information-circle" size={18} color={ICE_THEME.colors.primary} />
                  <Text style={styles.infoText}>{statusMessage}</Text>
                </View>
              ) : null}

              {/* Mode Switcher: USER Quick OTP Signup vs API User Login */}
              <View style={styles.modeTabRow}>
                <Pressable
                  onPress={() => {
                    setAuthMode('signup_otp');
                    setErrorMessage(null);
                    setStatusMessage(null);
                  }}
                  style={[styles.modeTabBtn, authMode === 'signup_otp' && styles.modeTabBtnActive]}
                >
                  <Text style={[styles.modeTabText, authMode === 'signup_otp' && styles.modeTabTextActive]}>
                    USER Signup (OTP)
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setAuthMode('api_login');
                    setErrorMessage(null);
                    setStatusMessage(null);
                  }}
                  style={[styles.modeTabBtn, authMode === 'api_login' && styles.modeTabBtnActive]}
                >
                  <Text style={[styles.modeTabText, authMode === 'api_login' && styles.modeTabTextActive]}>
                    API User Login
                  </Text>
                </Pressable>
              </View>

              {authMode === 'signup_otp' ? (
                <>
                  <Text style={styles.inputLabel}>Mobile Number (WhatsApp OTP)</Text>
                  <View style={styles.inputShell}>
                    <View style={styles.inputIconWrap}>
                      <Ionicons name="logo-whatsapp" size={18} color={ICE_THEME.colors.green} />
                    </View>
                    <TextInput
                      style={styles.input}
                      value={signupMobile}
                      onChangeText={(txt) => {
                        const digits = txt.replace(/\D/g, '').slice(0, 10);
                        setSignupMobile(digits);
                        if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
                          void triggerMobileOtpSend(digits, false);
                        }
                      }}
                      placeholder="Enter 10-digit WhatsApp mobile"
                      placeholderTextColor="#8BA3C4"
                      keyboardType="phone-pad"
                      maxLength={10}
                    />
                  </View>

                  {otpSentForMobile ? (
                    <View>
                      <Text style={styles.inputLabel}>6-Digit WhatsApp OTP</Text>
                      <View style={styles.inputShell}>
                        <View style={styles.inputIconWrap}>
                          <Ionicons name="key" size={18} color={ICE_THEME.colors.purple} />
                        </View>
                        <TextInput
                          style={styles.input}
                          value={signupOtp}
                          onChangeText={(txt) => {
                            const digits = txt.replace(/\D/g, '').slice(0, 6);
                            setSignupOtp(digits);
                            if (digits.length === 6 && otpSentForMobile) {
                              void triggerMobileOtpVerify(signupMobile, digits);
                            }
                          }}
                          placeholder="Enter 6-digit OTP"
                          placeholderTextColor="#8BA3C4"
                          keyboardType="number-pad"
                          maxLength={6}
                        />
                      </View>
                    </View>
                  ) : null}

                  <Pressable
                    onPress={() => {
                      if (!otpSentForMobile) {
                        void triggerMobileOtpSend(signupMobile, true);
                      } else {
                        void triggerMobileOtpVerify(signupMobile, signupOtp);
                      }
                    }}
                    disabled={isSubmitting}
                    style={({ pressed }) => [
                      styles.loginBtnOuter,
                      pressed && styles.pressedScale,
                      isSubmitting && styles.disabledBtn,
                    ]}
                  >
                    <LinearGradient
                      colors={['#10B981', '#059669', '#047857']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.loginBtnGradient}
                    >
                      {isSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <>
                          <Text style={styles.loginBtnText}>
                            {otpSentForMobile ? 'Verify OTP & Open Recharge' : 'Send WhatsApp OTP'}
                          </Text>
                          <Ionicons name="arrow-forward-circle" size={20} color="#FFFFFF" />
                        </>
                      )}
                    </LinearGradient>
                  </Pressable>
                </>
              ) : (
                <>
                  {/* User ID / Mobile Input */}
                  <Text style={styles.inputLabel}>User ID / Mobile Number</Text>
                  <View style={styles.inputShell}>
                    <View style={styles.inputIconWrap}>
                      <Ionicons name="person" size={18} color={ICE_THEME.colors.primary} />
                    </View>
                    <TextInput
                      style={styles.input}
                      value={userId}
                      onChangeText={setUserId}
                      placeholder="Enter User ID or 10-digit mobile"
                      placeholderTextColor="#8BA3C4"
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="next"
                    />
                  </View>

                  {/* Password Input */}
                  <Text style={styles.inputLabel}>Password</Text>
                  <View style={styles.inputShell}>
                    <View style={styles.inputIconWrap}>
                      <Ionicons name="lock-closed" size={18} color={ICE_THEME.colors.primary} />
                    </View>
                    <TextInput
                      style={styles.input}
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Enter your password"
                      placeholderTextColor="#8BA3C4"
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      returnKeyType={requireOtp ? 'next' : 'done'}
                      onSubmitEditing={() => {
                        if (!requireOtp) handleSignIn();
                      }}
                    />
                    <Pressable
                      onPress={() => setShowPassword((prev) => !prev)}
                      style={styles.eyeButton}
                      hitSlop={10}
                    >
                      <Ionicons
                        name={showPassword ? 'eye-off' : 'eye'}
                        size={19}
                        color={ICE_THEME.colors.navyMuted}
                      />
                    </Pressable>
                  </View>

                  {/* Conditional OTP Field */}
                  {requireOtp ? (
                    <View>
                      <Text style={styles.inputLabel}>Verification OTP</Text>
                      <View style={styles.inputShell}>
                        <View style={styles.inputIconWrap}>
                          <Ionicons name="key" size={18} color={ICE_THEME.colors.purple} />
                        </View>
                        <TextInput
                          style={styles.input}
                          value={otp}
                          onChangeText={setOtp}
                          placeholder="Enter 6-digit OTP"
                          placeholderTextColor="#8BA3C4"
                          keyboardType="number-pad"
                          maxLength={6}
                        />
                      </View>
                    </View>
                  ) : null}

                  {/* Glossy Primary Sign In CTA */}
                  <Pressable
                    onPress={handleSignIn}
                    disabled={isSubmitting}
                    style={({ pressed }) => [
                      styles.loginBtnOuter,
                      pressed && styles.pressedScale,
                      isSubmitting && styles.disabledBtn,
                    ]}
                  >
                    <LinearGradient
                      colors={['#3B82F6', '#2563EB', '#1D4ED8']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.loginBtnGradient}
                    >
                      {isSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <>
                          <Text style={styles.loginBtnText}>
                            {requireOtp ? 'Verify OTP & Sign In' : 'Sign In to Dashboard'}
                          </Text>
                          <Ionicons name="arrow-forward-circle" size={20} color="#FFFFFF" />
                        </>
                      )}
                    </LinearGradient>
                  </Pressable>
                </>
              )}

              {/* Quick Trust Pills */}
              <View style={styles.trustRow}>
                <View style={styles.trustChip}>
                  <Ionicons name="flash" size={13} color={ICE_THEME.colors.primary} />
                  <Text style={styles.trustChipText}>99.9% Uptime</Text>
                </View>
                <View style={styles.trustChip}>
                  <Ionicons name="wallet" size={13} color={ICE_THEME.colors.green} />
                  <Text style={styles.trustChipText}>Single Wallet</Text>
                </View>
                <View style={styles.trustChip}>
                  <Ionicons name="headset" size={13} color={ICE_THEME.colors.purple} />
                  <Text style={styles.trustChipText}>24x7 Support</Text>
                </View>
              </View>
            </View>

            {/* Collapsible API Server Config Pill (for Emulator / LAN / Production URL) */}
            <Pressable
              onPress={() => setShowServerConfig((prev) => !prev)}
              style={styles.serverToggleBtn}
            >
              <Ionicons name="server-outline" size={14} color={ICE_THEME.colors.navyMuted} />
              <Text style={styles.serverToggleText}>
                Server: {serverUrl} {showServerConfig ? '▲' : '▼'}
              </Text>
            </Pressable>

            {showServerConfig ? (
              <View style={styles.serverConfigCard}>
                <Text style={styles.serverHelpText}>
                  Use http://10.0.2.2:3000 on Android Emulator or your PC LAN IP (e.g.
                  http://192.168.1.10:3000) on a physical phone.
                </Text>
                <View style={styles.serverRow}>
                  <TextInput
                    style={styles.serverInput}
                    value={draftServerUrl}
                    onChangeText={setDraftServerUrl}
                    placeholder="http://10.0.2.2:3000"
                    placeholderTextColor="#8BA3C4"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={handleSaveServerUrl} style={styles.serverSaveBtn}>
                    <Text style={styles.serverSaveText}>Apply</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <Text style={styles.footerVersion}>Easy Recharge Solution • Android v1.0.0</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gradientBg: { flex: 1 },
  safeArea: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 28,
    justifyContent: 'center',
  },
  orbTopRight: {
    position: 'absolute',
    top: -60,
    right: -40,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(59, 130, 246, 0.16)',
  },
  orbBottomLeft: {
    position: 'absolute',
    bottom: -70,
    left: -50,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(14, 165, 233, 0.14)',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginBottom: 18,
  },
  ersBadge: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    ...ICE_THEME.shadows.floating,
  },
  ersBadgeText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    fontStyle: 'italic',
    letterSpacing: 0.4,
  },
  brandTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
  },
  brandSubtitle: {
    fontSize: 10.5,
    fontWeight: '700',
    color: ICE_THEME.colors.primary,
    letterSpacing: 0.8,
    marginTop: 2,
  },
  highlightBanner: {
    marginBottom: 16,
    borderRadius: ICE_THEME.radii.lg,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.8)',
    ...ICE_THEME.shadows.glass,
  },
  highlightGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  highlightIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  highlightTextCol: { flex: 1 },
  highlightTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  highlightSub: {
    color: '#E0F2FE',
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  glassCard: {
    backgroundColor: ICE_THEME.colors.glassCard,
    borderRadius: ICE_THEME.radii.xl,
    borderWidth: 1.5,
    borderColor: ICE_THEME.colors.glassBorder,
    padding: 20,
    ...ICE_THEME.shadows.glass,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  welcomeHeading: {
    fontSize: 21,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
  },
  welcomeSub: {
    fontSize: 12.5,
    color: ICE_THEME.colors.navyMuted,
    marginTop: 3,
  },
  secureTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: ICE_THEME.colors.greenSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: ICE_THEME.radii.pill,
  },
  secureTagText: {
    fontSize: 11,
    fontWeight: '800',
    color: ICE_THEME.colors.greenDark,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: ICE_THEME.radii.sm,
    padding: 10,
    marginBottom: 12,
  },
  errorText: {
    flex: 1,
    color: '#991B1B',
    fontSize: 12.5,
    fontWeight: '600',
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DBEAFE',
    borderColor: '#93C5FD',
    borderWidth: 1,
    borderRadius: ICE_THEME.radii.sm,
    padding: 10,
    marginBottom: 12,
  },
  infoText: {
    flex: 1,
    color: '#1E3A8A',
    fontSize: 12.5,
    fontWeight: '600',
  },
  inputLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: ICE_THEME.colors.navy,
    marginBottom: 6,
    marginLeft: 2,
  },
  inputShell: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: ICE_THEME.colors.inputBg,
    borderWidth: 1.2,
    borderColor: ICE_THEME.colors.inputBorder,
    borderRadius: ICE_THEME.radii.md,
    paddingHorizontal: 10,
    height: 48,
    marginBottom: 14,
  },
  inputIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#E0EDFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  input: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    color: ICE_THEME.colors.navy,
  },
  eyeButton: {
    padding: 6,
  },
  loginBtnOuter: {
    marginTop: 4,
    borderRadius: ICE_THEME.radii.pill,
    overflow: 'hidden',
    ...ICE_THEME.shadows.floating,
  },
  loginBtnGradient: {
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: ICE_THEME.radii.pill,
  },
  loginBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '800',
  },
  pressedScale: {
    transform: [{ scale: 0.985 }],
    opacity: 0.95,
  },
  disabledBtn: {
    opacity: 0.7,
  },
  trustRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: ICE_THEME.colors.divider,
    gap: 6,
  },
  trustChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#F1F6FF',
    paddingVertical: 7,
    borderRadius: ICE_THEME.radii.pill,
    borderWidth: 1,
    borderColor: '#E0ECFF',
  },
  trustChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: ICE_THEME.colors.navyMuted,
  },
  serverToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 16,
    paddingVertical: 6,
  },
  serverToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: ICE_THEME.colors.navyMuted,
  },
  serverConfigCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderRadius: ICE_THEME.radii.md,
    borderWidth: 1,
    borderColor: ICE_THEME.colors.glassStroke,
    padding: 12,
    marginTop: 6,
  },
  serverHelpText: {
    fontSize: 11,
    color: ICE_THEME.colors.slate,
    marginBottom: 8,
    lineHeight: 15,
  },
  serverRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  serverInput: {
    flex: 1,
    height: 38,
    backgroundColor: ICE_THEME.colors.inputBg,
    borderWidth: 1,
    borderColor: ICE_THEME.colors.inputBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 12.5,
    color: ICE_THEME.colors.navy,
    fontWeight: '600',
  },
  serverSaveBtn: {
    backgroundColor: ICE_THEME.colors.primary,
    paddingHorizontal: 14,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serverSaveText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  footerVersion: {
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    color: '#7A92B2',
    marginTop: 14,
  },
  modeTabRow: {
    flexDirection: 'row',
    backgroundColor: '#EAF2FE',
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
    gap: 6,
  },
  modeTabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeTabBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#1E3A8A',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  modeTabText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#5B7087',
  },
  modeTabTextActive: {
    color: '#1D4ED8',
    fontWeight: '800',
  },
});
