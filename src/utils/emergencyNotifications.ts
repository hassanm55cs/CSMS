export type EmergencyStatusNotification = {
  emergencyNotificationId: number;
  emergencyRequestId: number;
  status: string;
  message: string;
  createdAt: string;
  isRead: boolean;
};

export const emergencyNotificationKey = (item: EmergencyStatusNotification) =>
  String(item.emergencyNotificationId);
