# Timebox user guide

[فارسی](guide.fa.md)

**In short:** Timebox is a calendar where you plan your time in blocks. Add a block for each thing you want to do, tick it when it's done, and keep exams, homework and bills under **Deadlines**. Everything is saved on its own, and **Undo** brings back any change.

## Contents

1. [Start](#start)
2. [The screen](#the-screen)
3. [Plan your time with blocks](#plan-your-time-with-blocks)
4. [Quick add](#quick-add)
5. [Inbox: tasks without a time](#inbox-tasks-without-a-time)
6. [Deadlines](#deadlines)
7. [Semester and classes](#semester-and-classes)
8. [Projects](#projects)
9. [Stats](#stats)
10. [Categories](#categories)
11. [Themes and settings](#themes-and-settings)
12. [Undo and changes](#undo-and-changes)
13. [Backups](#backups)
14. [Keyboard shortcuts](#keyboard-shortcuts)
15. [Questions](#questions)

## Start

The first screen asks where your data should live. Pick one:

- **Sync with Google Drive:** Sign in with your Google account. Your data is saved as one file in your own Drive, so your phone and laptops show the same plan. Timebox can only see files it made itself.
- **Keep it on this device only:** No account is needed. Your data stays in this browser. You can switch to Drive later in **Settings**.
- **Use a local file:** On desktop Chrome or Edge, pick a `.sqlite` file on your computer.

Timebox works offline. On a phone, open the menu in your browser and choose **Add to Home screen** to install it like an app.

## The screen

- **Top bar:** Today, previous and next, the date range, the quick add bar, and the Day, Week and Month switch. The icons on the right open Stats, Changes, Projects, Semester, Categories, Settings and Help.
- **Calendar:** Your blocks for the day, week or month. Each block has its category's color.
- **Side panel:** Two tabs, **Inbox** and **Deadlines**. Drag its left edge to make it wider. Click a group name such as **Overdue** to fold it.
- **Save status:** The pill in the top bar shows **Saved** with the time, or **Saving…**. If saving fails, it shows **Retry**.

On a phone, the bottom bar switches between **Calendar** and **Inbox**, and the round **+** button adds something new. The **⋯** button at the top opens the other windows.

## Plan your time with blocks

A block is a piece of time for one thing, such as "Study 14:00–16:00".

- **Add a block:** Drag on an empty part of the calendar. On a phone, tap an empty slot.
- **Move a block:** Drag it. In week view you can drag it to another day.
- **Change its length:** Drag its top or bottom edge.
- **Edit a block:** Double-click it, or select it and press `Enter`.
- **Mark it done:** Select it and press `x`, or tick it in the block window. A done block turns muted and shows a check.
- **Skip it:** Choose **Skipped** in the block window. The block gets stripes.

Blocks can overlap. An overlapping block gets a dashed edge, so you notice it.

### Repeat a block

In the block window, choose **Repeat**. Pick a preset such as every week, or choose **Custom…** for something like every 2 weeks on Monday and Thursday. When you edit or delete one repeat, Timebox asks if you mean **Only this**, **This and following**, or **All**.

### Swap and push

- **Swap two blocks:** Hold `Alt` and drag one block onto another. On a phone, tap a block, choose **Swap…**, then tap the other block.
- **Push blocks away:** Hold `Shift` while you drop a block. The blocks under it move to the next free time.
- **Running late:** Open the **⋯** on a day's header and choose **Running late**. Pick how many minutes, and the rest of the day moves later.

Locked blocks never move on their own. Classes and exams are always locked.

### Focus timer

Select a block and press `f`. A timer counts down your focus time, beeps for a break, and marks the block done when it ends.

## Quick add

Type into the bar at the top and press `Enter`. You can also press `n` to jump to it. A preview shows what you'll get before you press `Enter`.

| You type | You get |
|---|---|
| `Study 14:00-16:00 #study` | A block today from 14:00 to 16:00 in Study |
| `Read paper @tom 9am ~90m` | A block tomorrow from 09:00 to 10:30 |
| `Gym every 2 weeks on mon, thu 7-8am` | A block every other week on Monday and Thursday |
| `Write report ~2h` | A task in the inbox that takes about 2 hours |
| `Pay rent every last fri` | A repeating task on the last Friday of each month |
| `HW3 {sun 23:59} ~4h` | A deadline on Sunday at 23:59 with 4 hours of work |
| `Fix parser +compiler ~2h` | A task in the project "compiler" |

What each part means:

- **Time:** `14:00`, `9am`, or a range like `14-16`.
- **Day:** `@today`, `@tom` (tomorrow), `@mon` to `@sun`, or a date like `@24/12`.
- **Category:** `#` and the category name, such as `#study`.
- **Length:** `~90m` or `~2h`.
- **Repeat:** `every` and a rule, such as `every week on mon, thu` or `every month`.
- **Deadline:** a date in curly brackets, such as `{sun 23:59}`.
- **Project:** `+` and the project name.

If you type no time, you get a task in the inbox instead of a block.

## Inbox: tasks without a time

The inbox holds things you need to do but haven't put on the calendar yet.

- **Add a task:** Type in **Add a task…** at the top of the inbox and press `Enter`.
- **Edit a task:** Double-click it. You can set a priority, a category, an estimate, a due date and a checklist.
- **Schedule a task:** Drag it onto the calendar. The block's length is the task's estimate.
- **Finish a task:** Tick its box.

A repeating task stays one row. When you tick it, its due date moves to the next time.

## Deadlines

Deadlines are dates that must not slip, such as exams, homework and bills. They stay apart from your blocks.

Open the **Deadlines** tab in the side panel, then choose **New deadline**. Give it a title and a date. The time is optional; without one, it's due at the end of that day.

### What the colors mean

The colored edge and the label on each deadline show how much time is left:

| Color | Meaning |
|---|---|
| Red | Overdue, or due in less than 24 hours |
| Amber | Due in less than 3 days |
| Blue | Due this week |
| Gray | Due later, or already closed |

A deadline with the **Highest** priority has a thicker edge and a flag. The small dot before the course or category name is that category's color.

### Open a deadline

Click a deadline row to open it. The arrow on the right turns when it's open. You'll see the exact countdown and these buttons:

- **Mark done:** You finished it on time.
- **Submitted late** or **Mark missed:** For a deadline that has already passed. Timebox never decides this for you.
- **Extend…:** Move it to a later date and note why.
- **Edit:** Change the title, date, priority and more.
- **Details:** See everything about it in one window.
- **Show on calendar:** Jump to its day.

### Know if you'll make it

Give a deadline an **effort**, such as 4 hours. Timebox then looks at your free time before the deadline and tells you if you're **On track**, **At risk**, or **Can't make it**. Choose **Plan** and Timebox suggests blocks in your free time. Keep the ones you like.

### Reminders on your phone

Timebox can't alert you while it's closed. To get reminders, open the **⋯** in the Deadlines tab and choose **Export to calendar**. Open the file on your phone, and your phone's calendar will ring before each deadline. Export again after you change your deadlines.

### Repeating deadlines and templates

Pick a repeat in the deadline window for weekly homework, monthly bills or yearly birthdays. Only the overdue ones and the next one show.

Templates fill in the usual settings for you. Some templates, such as **Job application** and **Call for papers**, add dated steps, and the row shows how many steps are done.

## Semester and classes

Open the **Semester** window with the cap icon in the top bar. It shows your semesters first. Click one to see its parts:

- **Overview:** The term dates, the class dates, the courses and your GPA.
- **Holidays and breaks:** Days with no classes.
- **Grades:** The grade for each course.
- **Courses:** One page for each course, with its exams, assignments and class times.

### Set up a new semester

Choose **New semester…**. A short setup guides you through seven steps: the term, the weeks, periods such as exams, holidays, courses, exams and assignments, and a final review. You can skip any step except the first two.

You can type dates in the Persian calendar, such as `1405/06/28`, or as `2026-09-19`.

After setup, your classes appear on the calendar on their own. They skip holidays and breaks. Click a class to mark it attended or skipped, move it, change the room, or cancel it. Only that one class changes.

### Grades

Add a score to each exam or assignment. The course then shows your grade so far. Set a **Target**, and Timebox tells you the average you need on what's left. When the final grade comes out, enter it on the course page. The semester shows its GPA, weighted by credits.

## Projects

A project is one bigger piece of work, such as a course project, a paper or a visa application. Open **Projects** with the folder icon.

- **New project:** Give it a name and, if you want, a finish date.
- **Link things to it:** Type `+` and the project name in quick add.
- **Track it:** Each project shows how much is done, its next milestone, and whether you're on pace.
- **Board:** See its tasks as **To do**, **Scheduled** and **Done**.

## Stats

Open **Stats** with the chart icon, or press `s`. It has four tabs:

- **Week:** The hours you planned and finished for each category, and your free time each day.
- **Trends:** Your hours over the last 12 weeks and how much you finished.
- **Heatmap:** One square for each day. A brighter square means more hours done.
- **Deadlines:** For the last 6 months, how many deadlines you finished on time, late or missed.

Hover over a bar or a square to see its exact number.

## Categories

Categories group your blocks and tasks, such as Study, Work and Health. Each one has a color, and that color shows on the calendar and in the lists.

Open **Categories** with the tag icon.

- **Rename:** Click a name and type.
- **Change the color:** Click the color dot and pick another one.
- **Add:** Type a name in **New category…** at the bottom and choose **Add**.
- **More:** The **⋯** button moves a category up or down, archives it, or deletes it. When you delete one, Timebox asks where its items should go.

## Themes and settings

Open **Settings** with the gear icon, or press `,`.

In **General**, pick a theme. Each card shows a preview:

- **Night:** dark blue-gray, the default
- **Light:** light and cool
- **Match device:** follows your phone or computer
- **Black:** pure black, which saves battery on OLED screens
- **Forest, Dusk, Crimson, Espresso, Violet and Ubuntu:** dark themes in green, warm orange, red, brown, purple, and Ubuntu orange

Settings also has your planning hours, the slot size, the first day of the week, how swaps work, and your storage.

## Undo and changes

- **Undo:** Press `Ctrl+Z` (`⌘Z` on a Mac), or choose **Undo** on the message at the bottom of the screen.
- **Redo:** Press `Ctrl+Shift+Z`.
- **Changes:** The clock icon lists everything you changed today. Choose **Undo** next to any change. If you edited that item again afterwards, the row says **Edited since** instead.

## Backups

Open **Settings** and find **The data file**:

- **Export .sqlite:** Download a copy of all your data.
- **Replace with a .sqlite…:** Load a copy you exported before. Timebox shows what's in both files before it replaces anything.
- **Daily snapshots:** Timebox keeps one copy a day for the last 7 days in this browser. Choose **Restore…** next to a day to go back to it.

## Keyboard shortcuts

Press `?` in the app to see this list. Shortcuts don't work while you're typing in a field, except `Esc`.

| Key | What it does |
|---|---|
| `d`, `w`, `m` | Day, week or month view |
| `t` | Go to today |
| `←` `→` | Previous or next |
| `n` | Quick add |
| `i` | Inbox |
| `u` | Deadlines |
| `Shift+P` | Projects |
| `s` | Stats |
| `,` | Settings |
| `?` | Help |
| `Enter` | Edit the selected block |
| `x` | Mark the selected block done, or planned again |
| `Delete` | Delete the selected block |
| `f` | Focus timer |
| `Alt+↑` `Alt+↓` | Move the block one slot |
| `Alt+Shift+↑` `Alt+Shift+↓` | Change when the block ends |
| `Alt+←` `Alt+→` | Move the block one day |
| `Shift+S` | Swap with another block |
| `[` `]` | Swap with the block before or after |
| `b` | Push away the blocks it covers |
| `l` | Running late |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` | Redo |
| `Esc` | Cancel or close |

## Questions

**Is my data private?**
Yes. Timebox has no server. Your data stays in your browser or in your own Google Drive.

**Can I use it on my phone and my laptop?**
Yes. Choose **Sync with Google Drive** on both. Use one device at a time, and give it a moment to save before you switch.

**I deleted something by mistake.**
Press `Ctrl+Z`, or open **Changes** with the clock icon and choose **Undo**.

**Why didn't I get a reminder?**
Timebox can't alert you while it's closed. Use **Export to calendar** in the Deadlines tab, and your phone's calendar will remind you.
