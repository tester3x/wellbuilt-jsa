import { Tabs, useRouter, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, Text } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { colors } from '@/constants/colors';
import MoreMenu from '@/components/MoreMenu';
import BackToTickets from '@/components/BackToTickets';
import BottomActionBar from '@/components/BottomActionBar';
import {Ionicons} from '@expo/vector-icons';
import {useJsaHome} from '../contexts/JsaHomeContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';

export function BottomBar({ state, navigation }: BottomTabBarProps) {
  const { t } = useLanguage();
  const { accent } = useTheme();
  const router = useRouter();
  const home=useJsaHome();
  useFocusEffect(useCallback(()=>{void home.refresh(true);},[home.refresh]));
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  if (keyboardOpen) return null;
  const historyRoute = state.routes.find(route => route.name === 'history')!;
  const indexRoute = state.routes.find(route => route.name === 'index')!;
  const historySelected = state.routes[state.index].key === historyRoute.key;
  const indexSelected = state.routes[state.index].key === indexRoute.key;
  const action=home.primary;
  const resume=action?.kind==='ticket'||action?.kind==='draft';
  const disabled=home.checking;
  const primaryLabel=disabled?'Checking…':!action?'Retry':resume?'Resume JSA':action.kind==='new'?'New JSA':'View Current JSA';
  const icon=resume?'play-circle-outline':!action?'refresh-outline':action.kind==='new'?'add-circle-outline':'document-text-outline';
  const primaryColor = indexSelected ? accent : colors.textMuted;
  return <BottomActionBar>
    <BackToTickets />
    <Pressable accessibilityRole="button" accessibilityLabel={t(primaryLabel)}
      disabled={disabled} accessibilityState={{disabled}}
      style={{ width: '100%', maxWidth: 160, height: 52, alignItems: 'center', justifyContent: 'center' }}
      onPress={() => {
        if(!action)void home.refresh(true);
        else if(action.kind==='ticket')router.push({pathname:'/offline-job',params:{requestId:action.id}} as any);
        else if(action.kind==='draft')router.push({pathname:'/steps',params:action.params} as any);
        else if(action.kind==='local')router.push({pathname:'/jsa-record',params:{id:action.id}} as any);
        else if(action.kind==='current')router.push('/current-jsa' as any);
        else router.navigate({ pathname: '/(tabs)', params: { newStandalone: String(Date.now()) } } as any);
      }}>
      {home.checking?<ActivityIndicator color={primaryColor}/>:<Ionicons size={26} name={icon} color={primaryColor}/>}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72} style={{ color: primaryColor, fontSize: 12, lineHeight: 16, fontWeight: '600' }}>{t(primaryLabel)}</Text>
    </Pressable>
    <MoreMenu placement="bottom" />
  </BottomActionBar>;
}

export default function TabLayout() {
  return <Tabs initialRouteName="index" screenOptions={{ headerShown: false }} tabBar={props => <BottomBar {...props} />}>
    <Tabs.Screen name="history" />
    <Tabs.Screen name="index" />
  </Tabs>;
}
