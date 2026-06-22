import fs from 'fs';
import path from 'path';
import { log } from '../lib/logging';

/**
 * Calendar Integration
 * Track interviews and important dates
 */

export interface CalendarEvent {
  id: string;
  title: string;
  company: string;
  jobId: string;
  eventType: 'interview' | 'phone_screen' | 'offer' | 'rejection' | 'followup';
  startTime: string;
  endTime?: string;
  location?: string;
  notes?: string;
  reminder?: number; // minutes before
  createdAt: string;
}

const CALENDAR_FILE = path.join(process.env.HOME || '', '.hiring-os-calendar.json');

export class CalendarManager {
  private events: CalendarEvent[] = [];

  constructor() {
    this.load();
  }

  private load() {
    try {
      if (fs.existsSync(CALENDAR_FILE)) {
        this.events = JSON.parse(fs.readFileSync(CALENDAR_FILE, 'utf-8'));
      }
    } catch (error) {
      log('WARN', `[CALENDAR] Failed to load events: ${error}`);
      this.events = [];
    }
  }

  private save() {
    try {
      fs.writeFileSync(CALENDAR_FILE, JSON.stringify(this.events, null, 2));
    } catch (error) {
      log('ERROR', `[CALENDAR] Failed to save events: ${error}`);
    }
  }

  // Add event
  addEvent(event: Omit<CalendarEvent, 'id' | 'createdAt'>): CalendarEvent {
    const newEvent: CalendarEvent = {
      ...event,
      id: `evt-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };

    this.events.push(newEvent);
    this.save();
    log('INFO', `[CALENDAR] Event added: ${event.title} @ ${event.company}`);
    return newEvent;
  }

  // Get all events
  getAllEvents(): CalendarEvent[] {
    return this.events.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
  }

  // Get upcoming events
  getUpcomingEvents(days: number = 7): CalendarEvent[] {
    const now = new Date();
    const future = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    return this.events.filter((e) => {
      const start = new Date(e.startTime);
      return start >= now && start <= future;
    });
  }

  // Get events by company
  getCompanyEvents(company: string): CalendarEvent[] {
    return this.events.filter((e) => e.company.toLowerCase() === company.toLowerCase());
  }

  // Get events by type
  getEventsByType(type: CalendarEvent['eventType']): CalendarEvent[] {
    return this.events.filter((e) => e.eventType === type);
  }

  // Update event
  updateEvent(id: string, updates: Partial<CalendarEvent>): boolean {
    const event = this.events.find((e) => e.id === id);
    if (event) {
      Object.assign(event, updates);
      this.save();
      log('INFO', `[CALENDAR] Event updated: ${id}`);
      return true;
    }
    return false;
  }

  // Delete event
  deleteEvent(id: string): boolean {
    const index = this.events.findIndex((e) => e.id === id);
    if (index >= 0) {
      const event = this.events.splice(index, 1)[0];
      this.save();
      log('INFO', `[CALENDAR] Event deleted: ${event.title}`);
      return true;
    }
    return false;
  }

  // Get events needing reminders
  getEventsNeedingReminders(): CalendarEvent[] {
    const now = new Date();

    return this.events.filter((e) => {
      if (!e.reminder) return false;

      const start = new Date(e.startTime);
      const reminderTime = new Date(start.getTime() - e.reminder * 60 * 1000);

      return now >= reminderTime && now < start;
    });
  }

  // Export to CSV
  exportToCSV(): string {
    const headers = [
      'Date',
      'Time',
      'Type',
      'Title',
      'Company',
      'Location',
      'Notes',
    ];

    const rows = this.events.map((e) => [
      new Date(e.startTime).toLocaleDateString(),
      new Date(e.startTime).toLocaleTimeString(),
      e.eventType,
      e.title,
      e.company,
      e.location || '',
      e.notes || '',
    ]);

    const csv = [headers, ...rows].map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\n');
    return csv;
  }

  // Get statistics
  getStats() {
    return {
      total: this.events.length,
      interviews: this.events.filter((e) => e.eventType === 'interview').length,
      phoneScreens: this.events.filter((e) => e.eventType === 'phone_screen').length,
      offers: this.events.filter((e) => e.eventType === 'offer').length,
      rejections: this.events.filter((e) => e.eventType === 'rejection').length,
      upcoming: this.getUpcomingEvents(7).length,
    };
  }
}

export const calendar = new CalendarManager();
