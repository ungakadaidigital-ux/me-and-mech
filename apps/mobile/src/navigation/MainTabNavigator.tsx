import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text } from 'react-native';
import type { MainTabParamList } from './types';
import { Colors } from '../theme/tokens';
import { DashboardScreen } from '../screens/dashboard/DashboardScreen';
import { JobListScreen } from '../screens/jobs/JobListScreen';
import { CustomerListScreen } from '../screens/customers/CustomerListScreen';
import { ReportsScreen } from '../screens/dashboard/ReportsScreen';
import { SettingsScreen } from '../screens/settings/SettingsScreen';

const Tab = createBottomTabNavigator<MainTabParamList>();

const TAB_ICONS: Record<keyof MainTabParamList, string> = {
  Dashboard: '🏠',
  Jobs: '🔧',
  Customers: '👥',
  Reports: '📊',
  Settings: '⚙️',
};

export function MainTabNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textSecondary,
        tabBarIcon: () => <Text style={{ fontSize: 20 }}>{TAB_ICONS[route.name]}</Text>,
      })}
    >
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ tabBarLabel: 'முகப்பு' }} />
      <Tab.Screen name="Jobs" component={JobListScreen} options={{ tabBarLabel: 'வேலைகள்' }} />
      <Tab.Screen name="Customers" component={CustomerListScreen} options={{ tabBarLabel: 'வாடிக்கையாளர்கள்' }} />
      <Tab.Screen name="Reports" component={ReportsScreen} options={{ tabBarLabel: 'அறிக்கைகள்' }} />
      <Tab.Screen name="Settings" component={SettingsScreen} options={{ tabBarLabel: 'அமைப்புகள்' }} />
    </Tab.Navigator>
  );
}
