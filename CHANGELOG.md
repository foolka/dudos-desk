# Changelog

## 0.8.1 · 2026-12-26

- У капч и инверсии новое оформление. Оставшееся время видно по цифрам и убывающей полоске на рабочем столе и в OBS.
- Закройте приложение через «Выход» в трее перед обновлением. Награды и источник OBS менять не нужно.
- Капча может переключить фокус игры. Остановить все эффекты: Ctrl+Shift+F12.

## 0.8.0 · 2026-12-22

- Создайте отдельную награду «Заморозить экран». На 30 секунд появится круг инея. До трёх участков не пересекаются; четвёртая покупка покрывает весь экран на 10 секунд, затем весь иней исчезает. При полной заморозке за повтор запрашивается возврат баллов.
- Иней и полноэкранное видео ждут друг друга. При высокой нагрузке приложение упрощает эффекты, а при длительной критической нагрузке запрашивает возврат за новые тяжёлые эффекты. В папке данных есть журнал нагрузки.
- У капч отдельное окно, у инверсии компактная плашка. Эффекты могут переключить фокус игры. Аварийная остановка: Ctrl+Shift+F12. Адрес источника OBS менять не нужно.

### Производительность

- Эффекты по-прежнему видны поверх игры. Для инверсии нужно меньше места, а иней подготавливается заранее. В OBS ничего менять не нужно.
- В трее редактор не обновляет историю и предпросмотр. Источник OBS получает изменения без частого опроса.
- Иней и видео не запускаются одновременно. При перегрузке оформление упрощается, а при устойчивой критической нагрузке за новые тяжёлые эффекты запрашивается возврат баллов.
- В папке данных появился журнал нагрузки во время эффектов.

## 0.7.1 · Локальная версия

- У «Заморозить экран» более резкие кристаллы и рваные, ветвистые края. При полной заморозке узоры остаются на месте.
- Награда и адрес источника OBS прежние.

## 0.7.0 · Локальная версия

- Новая отдельная награда «Заморозить экран» за 500 баллов. Источник OBS остаётся прежним.
- Каждая покупка покрывает инеем треть экрана на 30 секунд. Четвёртая при трёх активных участках замораживает весь экран на 10 секунд, затем весь иней исчезает.
- За покупки во время полной заморозки баллы возвращаются автоматически. Рулетки работают независимо.

## 0.6.0 · Локальная версия

- Одинаковый эффект не выпадает дважды подряд в одной рулетке, если есть другой доступный вариант.
- Новые покупки можно вернуть из истории после эффекта. Возврат показывает зрителя и требует подтверждения; уже подтверждённые в Twitch старые покупки вернуть нельзя.
- Пауза Dudos ставит награды на паузу в Twitch, не скрывая их. В настройках видно текущее состояние, лимит и откат.
- Добавлено подтверждение запуска обработчика управления и понятная ошибка, если он не запустился. Настройки, медиа и привязки наград сохранены.

## 0.5.1 - 2026-11-09

- Removed the Reward Desk import button, its tooltip and the desktop import action. Previously imported media, settings and Twitch bindings are preserved.
- Custom scares are still added directly to Dudos Lite. OBS recovery and Windows taskbar pinning remain available.
- Fixed concurrent status polling discarding a just-saved language, theme or connection setting in the editor.
- Public release includes the fullscreen video/image roulette introduced in 0.5.0. Existing profiles and Twitch bindings are preserved.

## 0.5.0 - 2026-11-09 (local build)

- Custom fullscreen video/image scares in the existing Dudos Lite roulette, displayed on the selected monitor and in OBS. No additional Twitch reward is created.
- Per-item weights, volume, image duration, replacement audio, independent entry/exit animations, duration and direction. Silent editor preview and delayed desktop test.
- Read-only import from local Reward Desk and Reward Desk OBS profiles with independent media copies, backup, atomic commit and duplicate protection. Source records and Twitch credentials are not changed.
- Shared media timeline, late-source seeking, transparent surround and bounded loading/playback. Stop disposes media, audio and animation together.
- RU/UK/EN and light/dark editor; new unit and isolated browser tests. Local installers only; no release publication.

## 0.4.1

- Первый публичный выпуск: открытый репозиторий, установщик EXE и portable ZIP с контрольными суммами.
- Страница приложения на русском, украинском и английском с инструкцией, предупреждением о фокусе и скриншотами соответствующего языка.
- Убрана отметка PRIVATE из интерфейса. Существующие награды, вход Twitch, медиа, настройки и постоянная ссылка OBS сохраняются.
- Возможности 0.4.0 сохранены: семь эффектов, две рулетки, инверсия WASD и мыши с отдельной длительностью. Совместимость с конкретной игрой нужно проверять до эфира.

## 0.4.0

- Два новых эффекта в сильной рулетке: W ↔ S / A ↔ D и инверсия движения мыши по обеим осям. По умолчанию по 20 секунд, независимая длительность 1–120 секунд.
- Небольшое уведомление с обратным отсчётом на экране и в OBS; безопасный предпросмотр и описания на русском, украинском и английском.
- Временный перехват без драйверов и изменения настроек Windows. Остановка по таймеру, Ctrl + Shift + F12, закрытию приложения и watchdog; уход из активного окна снимает инверсию и ставит очередь на паузу. Обработка зажатых клавиш и освобождение перед заменой эффекта.
- Совместимость зависит от игры, Raw Input, античита и прав запуска. Автоматические тесты не перехватывают реальный ввод; проверка в конкретной игре нужна отдельно.
- Обновление добавляет только новые эффекты с резервной копией: прежние награды, настройки, история, медиа и постоянная ссылка OBS сохраняются.
- Согласование версии страницы OBS до выдачи эффекта, перезагрузка устаревшего клиента без потери очереди. Для источника 0.3.x может потребоваться одно ручное обновление, если автовосстановление не включено.

## 0.3.4

- Fixed the uncovered taskbar-height strip under desktop effects. Windows now receives the full selected monitor bounds again after creating the hidden window, including monitors with nonzero coordinates and display scaling.
- Preserved passive effects without focus requests, interactive captcha input, emergency stop and OBS mirroring. Profiles, rewards, source URLs and taskbar shortcuts are unchanged.
- Added native hidden-window geometry and edge-pixel regression checks, plus taskbar-side and scaled-coordinate unit tests. The checks do not show desktop effects or install input hooks.

## 0.3.3

- Added an explicit Windows taskbar pin button and live status in the standalone app settings, in RU/UK/EN. Windows asks for confirmation; unsupported systems show manual instructions.
- Kept installer identity, executable path and shortcut icon stable across updates. A shortcut belonging to another app copy is never silently redirected.
- Added isolated pinning tests for consent cancellation, duplicate clicks, shortcuts and trusted renderer access. OBS plugins and profiles are unchanged.

## 0.3.2

- Added independent size sliders for text and arrow captchas: 50-200%, in 5% steps, with a live preview. The entire card scales together, including text, input, arrows and countdown.
- Desktop effects and the OBS mirror use the same size. Saved changes apply to new activations, without resizing an already accepted effect or resetting its input.
- Existing profiles retain the original 100% size and all other settings. Added legacy-profile, persistence, preview, geometry and scaled desktop-to-OBS input regression checks.

## 0.3.1

- The OBS mirror now shows live arrow-captcha progress, resets after a wrong arrow, and text-captcha typing, deletion and incorrect-code feedback.
- Existing captcha frames update without replaying their sound, rebuilding the card or resetting the countdown. Reconnecting OBS restores the current input state.
- A solved captcha keeps its final frame visible for up to 750 ms, without extending its deadline; mouse blocking is released immediately on completion.
- Captcha input is accepted only from the trusted desktop effect window, remains in memory and is not written to history. The OBS API remains read-only.
- Existing profiles, Twitch rewards, media and OBS URLs are unchanged.

## 0.3.0

- Both captchas request focus as soon as their input is ready and block mouse input for at most five seconds. Keyboard input and emergency stop remain available.
- A separate short-lived mouse helper releases on timeout, lost focus, completion, stop, window closure or missing app heartbeat. Previews and automated tests never install input hooks.
- Prominent three-language OBS source-name guidance explains exact names, enabling the mode guard, refunds and pending purchases during connection/configuration errors.
- Inactive-game and blocked-mode refunds are announced in Twitch chat from the channel account only after cancellation is confirmed, with the outcome recorded in activity. Existing users can grant the additional chat permission by signing in again.
- Mode refunds are checked even when the OBS mirror is hidden; allowed effects still wait for a ready mirror. Duplicate purchases do not repeat announcements.
- Existing profiles, reward bindings, media and OBS source URLs are preserved.

## 0.2.1

- Disabled reward limits no longer send a placeholder value of 1 to Twitch; configured positive limits and cooldowns remain unchanged.
- The main status shows when rewards are waiting for the OBS browser source, including before the first purchase.
- Held purchases and processing retries are recorded in activity with their reason, without repeating the same entry every 15 seconds.
- Added regression coverage for disabled limits, OBS waiting/reconnection and real reward processing without desktop effects.

## 0.2.0

- Direct Twitch authorization and reward creation, editing and deletion; removed external bot trigger code and HTTP trigger endpoint.
- EventSub plus 15-second reconciliation of pending purchases, persistent deduplication and retryable fulfillment/refund requests.
- Editable reward price, color, prompt, pause, limits and cooldown; local drafts do not publish themselves.
- Default wait for OBS before reward activation, and one-button local OBS setup.
- Bounded recovery of this profile's active OBS source without changing scenes, streaming or recording.
- Updated three-language interface, documentation and screenshots; existing profiles and effects are preserved.

## 0.1.0

- Independent Dudos Desk desktop app with EXE installer and portable ZIP.
- Five local visual effects, two weighted categories, custom audio and monitor selection.
- Safe embedded preview, ten-second delayed tests, bounded durations and emergency stop.
- Persistent redemption deduplication, optional read-only OBS mode guard, authenticated loopback integration.
- OBS mirror reconnects after app restarts; private stable source URL.
- Russian, Ukrainian and English interface; light and dark themes.
- Prominent warning about game/captcha focus changes.
- Stable profile identity, transactional settings, backups and separate copied audio files.
