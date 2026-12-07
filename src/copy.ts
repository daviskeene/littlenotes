export const copy = {
  meta: {
    appTitle: 'Little Notes',
    letterTitle: 'A note · Little Notes',
    letterTitleFrom: (sender: string) => `A note from ${sender} · Little Notes`,
    tagline: 'Custom notes for any occasion.',
    description:
      'Write custom notes with themes, photos, stickers, and songs, then send them as a private link—no account needed.',
  },

  library: {
    /** Accessible name for the gallery of notes on home. */
    label: 'Your notes',
    untitled: 'Untitled',
    /** Accessible label for the card button that starts deleting a note. */
    deleteLabel: 'Delete note',
    deleteConfirmHeading: 'Delete this note?',
    deleteDraftConfirm: 'This draft lives only in this browser and can’t be recovered.',
    deleteSentConfirm:
      'Should the sent note stay live at its link, or be taken down too?',
    deleteCopyOnly: 'Delete only this copy',
    takeDownAndDelete: 'Take down and delete',
    takeDownFailed:
      'This note couldn’t be taken down right now, so check your connection and try again.',
    saveBackup: 'Save backup',
    loadBackup: 'Load backup',
    /** File name for a downloaded backup; `date` is formatted as YYYY-MM-DD. */
    backupFileName: (date: string) => `notes-backup-${date}.json`,
    backupSaved: 'Your backup has been saved.',
    backupSaveFailed:
      'Your backup couldn’t be saved right now, so try again in a moment.',
    backupLoaded: (count: number) =>
      count === 0
        ? 'That backup didn’t contain any notes.'
        : count === 1
          ? 'One note was loaded from your backup.'
          : `${count} notes were loaded from your backup.`,
    backupLoadFailed:
      'That file isn’t a Little Notes backup, so choose one saved from here and try again.',
    /** Shown when a readable backup file could not be written into this browser’s storage. */
    backupStoreFailed:
      'That backup couldn’t be saved in this browser right now, so try again in a moment.',
  },

  editor: {
    titleLabel: 'Note title',
    bodyLabel: 'Note',
    senderLabel: 'Your name',
    senderPlaceholder: 'Your name (optional)',
    imageLabel: 'Photo in note',
    /** Accessible name for the handle that resizes a selected photo. */
    imageWidth: 'Photo width',
    /** Spoken value of the resize handle; `percent` is the photo’s width as a share of the text column. */
    imageWidthValue: (percent: number) => `${percent} percent of the page width`,
    /** Accessible name for the handle that turns a selected free photo. */
    imageRotation: 'Photo rotation',
    /** Spoken value of the rotation handle; `degrees` is negative when turned counterclockwise. */
    imageRotationValue: (degrees: number) => {
      if (degrees === 0) return 'Upright';
      const amount = Math.abs(degrees);
      const unit = amount === 1 ? 'degree' : 'degrees';
      return degrees > 0
        ? `Turned ${amount} ${unit} clockwise`
        : `Turned ${amount} ${unit} counterclockwise`;
    },
    /** Button on a selected photo in the text that lifts it so it can be placed anywhere on the page. */
    liftImage: 'Place photo freely',
    /** Button on a selected free photo that sets it back into the text. */
    setImageInText: 'Put photo back in the text',
    /** Button on a selected free photo that draws it above the photo it overlaps. */
    bringForward: 'Bring forward',
    /** Button on a selected free photo that draws it below the photo it overlaps. */
    sendBackward: 'Send backward',
    /** Accessible description of a selected free photo, naming the keys that place it. */
    freeImageKeys:
      'Use the arrow keys to move this photo, comma or period to turn it, Shift for larger steps, and the square brackets to send it backward or bring it forward.',
    removeImage: 'Remove photo',
    removeEmbed: 'Remove player',
    toolbar: {
      label: 'Formatting',
      bold: 'Bold',
      italic: 'Italic',
      underline: 'Underline',
      strikethrough: 'Strikethrough',
      link: 'Link',
      openLink: 'Open link',
      removeLink: 'Remove link',
      linkUrlLabel: 'Link address',
      linkUrlPlaceholder: 'Paste or type a link',
    },
    /** Accessible name for the editor top-bar button that returns to the home gallery. */
    backToHome: 'Back to notes',
    /** Status shown in the editor top bar when a sent note has been edited since it was last sent. */
    editedSinceSending: 'Edited since sending',
  },

  song: {
    /** Accessible name of the search field in the Song tray. */
    searchLabel: 'Search for a song',
    /** Placeholder of the search field, which also takes a pasted Spotify or YouTube link. */
    searchPlaceholder: 'Search for a song or paste a link',
    /** The line under the search field before anything is typed; carries Apple’s required attribution. */
    hint: 'Songs play as 30-second previews provided courtesy of iTunes. Paste a Spotify or YouTube link for the whole song.',
    /** Announced to screen readers while a search is under way. */
    searching: 'Searching for songs',
    /** Announced to screen readers when search results arrive. */
    found: (count: number) => (count === 1 ? '1 song found' : `${count} songs found`),
    /** Shown when a search finds nothing. */
    empty: 'No songs match that search, so try fewer words or the artist’s name.',
    /** Shown when the catalog could not be reached. */
    failed: 'Songs couldn’t be searched right now, so check your connection and try again.',
    /** Shown when Apple turns searches away for coming too often. */
    busy: 'Too many searches were made at once, so wait a minute and try again.',
    /** Accessible name of the button on a cover that plays its preview. */
    playPreview: (title: string) => `Play preview of ${title}`,
    /** The same button while that preview plays. */
    pausePreview: (title: string) => `Pause preview of ${title}`,
    /** Accessible name of the chosen song’s row in the Song tray. */
    chosenLabel: 'Chosen song',
    /** Alternative text of Apple’s badge, which links to the song on Apple Music. */
    badgeAlt: 'Listen on Apple Music',
    /** Accessible name of the reader’s play button once the preview has finished. */
    playAgain: 'Play song again',
    /** Shown on the reader’s player when the preview cannot be played. */
    unavailable:
      'This preview couldn’t be played right now, but you can still listen on Apple Music.',
    /** Quiet attribution line at the end of a note whose song is an Apple preview. */
    attribution: 'Song preview provided courtesy of iTunes.',
    unsupported: 'Paste a link to a single Spotify track or YouTube video, or search for the song.',
    remove: 'Remove song',
    /** Accessible names for the reader’s play and pause control. */
    play: 'Play song',
    pause: 'Pause song',
  },

  letter: {
    /** Accessible titles for player iframes. */
    embedTitle: {
      spotify: 'Spotify player',
      youtube: 'YouTube player',
      appleMusic: 'Apple Music player',
      x: 'Post on X',
      instagram: 'Instagram post',
      tiktok: 'TikTok video',
    },
  },

  media: {
    unsupportedFile:
      'That file couldn’t be read as a photo, so try a JPEG or PNG instead.',
    imageTooLarge:
      'That photo is still over the 2 MB limit, so try a smaller one.',
    letterLimitReached:
      'A note can hold up to 20 photos and 10 MB total, so remove one or pick a smaller photo.',
  },

  send: {
    /** Button in the writing view that opens the send dialog. */
    trigger: 'Send',
    heading: 'Send this note',
    sentHeading: 'Sent',
    /** Accessible name for the choice of who can open the note. */
    visibilityLabel: 'Who can open this note',
    /** Label for the choice of opening animation in the send dialog. */
    openingLabel: 'Opening animation',
    /** Button that replays the selected opening animation on the thumbnail. */
    previewOpening: 'Preview',
    /** Accessible name for the preview button when replaying a named opening animation. */
    previewOpeningLabel: (name: string) => `Preview ${name} opening`,
    openOptionLabel: 'Anyone with the link',
    passcodeOptionLabel: 'Passcode',
    passcodeOptionDescription: 'Encrypted in your browser before sending. Readers need a passcode you share separately.',
    passcodeLabel: 'Passcode',
    passcodePlaceholder: 'Choose a passcode',
    passcodeKeepPlaceholder: 'Enter passcode to re-encrypt this update',
    passcodeRule: 'Use at least 4 characters, or generate a passphrase.',
    generatePasscode: 'Generate passphrase',
    copyPasscode: 'Copy passcode',
    copyPasscodeFailed:
      'The passcode couldn’t be copied automatically, so copy it from the field above.',
    emptyBody: 'Add something to your note before sending it.',
    submit: 'Send note',
    sending: 'Sending…',
    sentConfirmation: 'Your note is ready to share at this link.',
    linkLabel: 'Note link',
    copyLink: 'Copy link',
    copied: 'Copied',
    copyFailed:
      'The link couldn’t be copied automatically, so copy it from the field above.',
    /** How many times a sent note has been opened, shown beneath its link. */
    opens: (count: number) =>
      count === 0 ? 'Not opened yet' : count === 1 ? 'Opened once' : `Opened ${count.toLocaleString()} times`,
    update: 'Update',
    updating: 'Updating…',
    updated: 'The note at this link has been updated.',
    takeDown: 'Take down',
    takingDown: 'Taking down…',
    takeDownConfirmHeading: 'Take down this note?',
    takeDownConfirmBody:
      'The link will stop working, though your draft will stay in this browser.',
    takenDown: 'This note has been taken down and its link no longer works.',
    firstSendBackupHint:
      'Your notes live only in this browser, so save a backup if you want to keep your drafts or update sent notes later.',
    backupRestored:
      'Your backup restored permission to change this note, so you can try again now.',
    backupWithoutAccess:
      'That backup doesn’t include permission to change this note, so try another backup or use the browser where you sent it.',
    errors: {
      offline: 'You’re offline, so reconnect and try again.',
      tooLarge:
        'This note is over the 10 MB limit, so shorten it or remove a photo and try again.',
      serverUnavailable:
        'Little Notes couldn’t be reached right now, so try again in a moment.',
      alreadyTakenDown:
        'This note has already been taken down, so send it again if you’d like a new link.',
      unauthorized:
        'This browser doesn’t have permission to change this note, so load a backup here or update it from the browser where you sent it.',
      rateLimited:
        'Too many notes were sent from here recently, so wait a little while and try again.',
      challengeFailed:
        'Verification didn’t finish, so wait a moment or complete the check above and try again.',
      invalid:
        'Something in this note couldn’t be sent, such as a photo that’s no longer in this browser, so remove or replace it and try again.',
    },
  },

  reader: {
    loading: 'Loading note',
    open: 'Open note',
    passcodeLabel: 'Passcode',
    wrongPasscode: 'That passcode didn’t match, so try again.',
    lockedOut: (minutes: number) =>
      minutes <= 1
        ? 'Too many incorrect passcodes were entered, so wait 1 minute before trying again.'
        : `Too many incorrect passcodes were entered, so wait ${minutes} minutes before trying again.`,
    notFound:
      'This note couldn’t be found because the link is incomplete or it was taken down, so check with whoever sent it.',
    loadFailed:
      'This note couldn’t be loaded right now, so check your connection and try again.',
    /** The colophon at the end of an open note reads `footerBefore` + linked `footerName` + `footerAfter`; the linked words go home. There is no closing period. A song credit, when there is one, follows after `footerSeparator`. */
    footerBefore: 'Send your own ',
    footerName: 'little note',
    footerAfter: '',
    /** Between the colophon and the song’s credit when both share one line. */
    footerSeparator: ' · ',
    /** Link home from the page shown when a note cannot be found. */
    footerLink: 'Write a note',
    /** Closed-note heading when the writer provided a name. */
    closedSentBy: (sender: string) => `${sender} sent you a note`,
    /** Closed-note heading when no sender name was given. */
    closedSentAnonymous: 'Someone sent you a note',
    /** Closed-note date line; `date` is a preformatted date or relative-time string. */
    closedSentDate: (date: string) => `Sent ${date}`,
    /** Accessible name for the floating song player on an open note. */
    songPlayerLabel: 'Song player',
  },

  snippet: {
    /** Action shown in the selection popover to open the snippet creator. */
    trigger: 'Share snippet',
    /** Accessible name for the floating bar that offers to share the selected text. */
    selectionToolbarLabel: 'Share selected text',
    /** Modal heading for the snippet creator. */
    heading: 'Share snippet',
    /** Accessible name for the live snippet card preview. */
    previewLabel: 'Snippet preview',
    /** Accessible name for the card aspect-ratio selector. */
    formatLabel: 'Card shape',
    formats: {
      card: 'Card',
      story: 'Story',
      wide: 'Wide',
    },
    /** Toggle to show or hide the note’s title on the card. */
    includeTitle: 'Include title',
    /** Toggle to show or hide the sender’s name on the card. */
    includeFrom: 'Include sender name',
    /** Export action that downloads a PNG image. */
    saveImage: 'Save image',
    saved: 'Saved',
    /** Export action that copies the PNG image to the clipboard. */
    copyImage: 'Copy image',
    copied: 'Copied',
    /** Export action that opens the device’s native share sheet with the PNG image. */
    share: 'Share',
    /** Status announced to screen readers when the image is saved or copied. */
    savedStatus: 'Snippet image saved.',
    copiedStatus: 'Snippet image copied to your clipboard.',
    /** Shown when copying the PNG to the clipboard fails. */
    copyFailed: 'The image couldn’t be copied right now, so save it instead.',
    /** Shown when rendering, saving, or sharing the PNG fails. */
    exportFailed: 'The image couldn’t be created right now, so try again in a moment.',
    /** Default file name when saving a snippet PNG. */
    fileName: 'little-note-snippet.png',
    /** Subtle brand host printed in the snippet card’s colophon. */
    watermarkHost: 'sendlittlenotes.com',
  },

  legacy: {
    banner:
      'This note comes from an older version of Little Notes, so it can only be read here.',
  },

  common: {
    cancel: 'Cancel',
    close: 'Close',
    retry: 'Try again',
    delete: 'Delete',
  },

  home: {
    filters: {
      /** Accessible name for the gallery filter control. */
      label: 'Filter notes',
      all: 'All',
      drafts: 'Drafts',
      sent: 'Sent',
    },
    /** Gallery item state for a draft; `when` is a preformatted date or relative-time string. */
    draftState: (when: string) => `Draft, edited ${when}`,
    /** Gallery item state for a sent note; `when` is a preformatted date or relative-time string, and `opens` is omitted when tracking is unavailable. */
    sentState: (when: string, opens?: number) => {
      const base = `Sent ${when}`;
      if (opens === undefined) return base;
      return opens === 1 ? `${base} · 1 open` : `${base} · ${opens.toLocaleString()} opens`;
    },
    emptyDrafts:
      'Nothing is sitting half-written right now, so start a new note whenever someone comes to mind.',
    emptySent:
      'You haven’t sent a note yet, so open a draft whenever it feels ready to share.',
    /** Single sentence shown above the templates when the writer has no notes yet. */
    firstRun:
      'Pick a starting point for a note to a friend, add photos, stickers, or a song, and send it as a link.',
    /** Shown on home after an editor link pointed at a note this browser doesn’t have. */
    noteNotFound:
      'That note isn’t in this browser. It may have been deleted or written somewhere else.',
    /** Accessible name for the Write tray of templates. */
    startHeading: 'Start a note',
  },

  templates: {
    birthday: {
      name: 'Birthday',
      titlePrompt: 'Happy birthday',
      bodyPrompt:
        'Start with one good moment from their past year instead of the usual birthday lines. You can leave the toast for the end.',
    },
    thankYou: {
      name: 'Thank you',
      titlePrompt: 'A proper thank-you',
      bodyPrompt:
        'Name the part you haven’t stopped appreciating, especially if they brushed it off at the time. A specific thank-you always lands better than a grand one.',
    },
    thinkingOfYou: {
      name: 'Thinking of you',
      titlePrompt: 'On my mind',
      bodyPrompt:
        'Tell them what brought them to mind today, even if it was only a song or a stray memory. A note like this doesn’t need a big occasion or a neat ending.',
    },
    justBecause: {
      name: 'Just because',
      titlePrompt: 'Out of the blue',
      bodyPrompt:
        'Pass along a story you meant to tell them, a photo you stumbled across, or a song you’ve been playing all week. The best notes rarely wait for an occasion.',
    },
    blank: {
      name: 'Blank',
      titlePrompt: 'Title',
      bodyPrompt: 'Begin anywhere.',
    },
  },

  /** Names of the note themes, keyed by theme id. */
  themes: {
    plain: 'Plain',
    riso: 'Riso',
    pop: 'Pop',
    blush: 'Blush',
    grove: 'Grove',
    liner: 'Liner',
    sunroom: 'Sunroom',
    cobalt: 'Cobalt',
    matcha: 'Matcha',
    afterhours: 'Afterhours',
    velvet: 'Velvet',
    tide: 'Tide',
  },

  /** Names of the note opening animations, keyed by opening id. */
  openings: {
    bloom: 'Bloom',
    confetti: 'Confetti',
    sparkles: 'Sparkles',
    hearts: 'Hearts',
    unfold: 'Unfold',
    petals: 'Petals',
  },

  dock: {
    /** Accessible name for the editor’s tool dock. */
    label: 'Note tools',
    theme: 'Theme',
    text: 'Text',
    photo: 'Photo',
    sticker: 'Sticker',
    song: 'Song',
    trays: {
      /** Accessible name for the Theme tray. */
      themeLabel: 'Themes',
      /** Accessible name for the Text tray. */
      textLabel: 'Text styles',
      /** Accessible name for the Photo tray. */
      photoLabel: 'Photos',
      /** Accessible name for the Sticker tray. */
      stickerLabel: 'Stickers',
      /** Accessible name for the Song tray. */
      songLabel: 'Song',
      /** Action inside the Photo tray that opens the device photo picker. */
      addPhotos: 'Add photos',
      photoHint: 'On a wide screen, drag photos anywhere on the page.',
    },
  },

  text: {
    title: 'Title',
    heading: 'Heading',
    body: 'Body',
    quote: 'Quote',
    list: 'List',
  },

  stickers: {
    /** Accessible name for a placed sticker; `name` is the sticker’s label. */
    placedLabel: (name: string) => `${name} sticker`,
    /** Accessible name for removing a placed sticker; `name` is the sticker’s label. */
    removeLabel: (name: string) => `Remove ${name} sticker`,
    /** Accessible name for the handle that resizes a selected sticker. */
    size: 'Sticker size',
    /** Accessible name for the handle that turns a selected sticker. */
    rotation: 'Sticker rotation',
    /** Spoken value of the size handle of a sticker stuck on a photo, whose size is measured against the photo. */
    photoSizeValue: (percent: number) => `${percent} percent of the photo’s width`,
    /** Accessible description of a selected sticker, naming the keys that place it. */
    keys: 'Use the arrow keys to move this sticker, comma or period to turn it, Shift for larger steps, the square brackets to send it backward or bring it forward, and Delete to remove it.',
    /** Names of the built-in stickers, keyed by sticker id; shown as tooltips and spoken as "{name} sticker". */
    names: {
      stamp: 'Stamp',
      airmail: 'Airmail label',
      tape: 'Tape',
      seal: 'Wax seal',
      goldStar: 'Gold star',
      heart: 'Heart',
      daisy: 'Daisy',
      sun: 'Sunshine',
      moon: 'Crescent moon',
      cake: 'Birthday cake',
      ribbon: 'Ribbon bow',
      clover: 'Four-leaf clover',
      coffee: 'Coffee mug',
      cassette: 'Cassette tape',
      envelope: 'Love letter',
      postmark: 'Postmark',
      underline: 'Underline',
      arrow: 'Arrow',
      circle: 'Circle',
      burst: 'Burst',
      exclaim: 'Exclamation marks',
      xo: 'XO',
      sparkles: 'Sparkles',
      squiggle: 'Squiggle',
      hearts: 'Floating hearts',
      smiley: 'Smiley face',
    },
  },

  preview: {
    /** Button in the editor top bar that opens the reader preview. */
    trigger: 'Preview',
    /** Button in preview mode that returns to the editor. */
    backToEditing: 'Back to editing',
  },

  shell: {
    /** Link that appears on keyboard focus and jumps to the page’s content. */
    skipToContent: 'Skip to content',
    /** Accessible name for the wordmark, which links home. */
    homeLabel: 'Little Notes, home',
    about: 'About',
    dock: {
      /** Accessible name for the dock on home and About. */
      label: 'Little Notes actions',
      /** The dock’s primary action, which opens the tray of templates. */
      write: 'Write',
      /** Dock item that opens the backup tray. */
      backup: 'Backup',
      /** Accessible description of the dot on Backup, shown while any notes here aren’t backed up. */
      backupBehind: 'Not everything in this browser is backed up.',
    },
  },

  backup: {
    /** Heading of the backup tray and of the status on About; `count` is at least 1. */
    notesHere: (count: number) =>
      count === 1 ? '1 note in this browser' : `${count} notes in this browser`,
    /** Heading of the backup tray and of the status on About when this browser holds no notes. */
    noNotesHere: 'No notes in this browser',
    /** Status when notes are here and no backup has been saved from this browser. */
    never: 'Not backed up yet',
    /** Status when every note is in the latest backup; `date` is a short date such as "Nov 27". */
    current: (date: string) => `Backed up on ${date}`,
    /** Status when some notes are new or changed since the latest backup; `date` is a short date. */
    behind: (count: number, date: string) =>
      count === 1
        ? `1 note is new or changed since your backup on ${date}`
        : `${count} notes are new or changed since your backup on ${date}`,
    /** What a backup is, in the backup tray. */
    explain:
      'Little Notes saves your writing completely offline; you can download a backup of your notes to keep them safe or bring them to another browser.',
    /** The backup tray’s explanation when this browser holds no notes, where only loading is offered. */
    explainEmpty:
      'Little Notes saves your writing completely offline, so if you saved a backup elsewhere, you can bring your notes here.',
    /** The sentence after the explanation, whose middle part links to where About explains backups. */
    learnMoreBefore: 'For more info, read ',
    learnMore: 'how backups work',
    learnMoreAfter: '.',
  },

  about: {
    /** Browser tab title for the About page. */
    title: 'About · Little Notes',
    /** Search and link description for the About page. */
    description:
      'How Little Notes works: local-first drafts, private links, end-to-end encrypted passcodes, songs, backups, and taking a note down.',
    heading: 'About Little Notes',
    intro:
      'Little Notes is a tiny web app for making custom notes to send to people. You can customize the note’s theme, add photos, stickers, or music to make it yours, then send it as a link.',

    /* Drafts: src/core/drafts.ts (IndexedDB), exportBackup and importBackup. */
    whereHeading: 'Where your notes live',
    where: [
      'All notes are saved privately as drafts before they’re sent. For now, there’s no need to make an account, so your notes data lives in your browser. You can optionally save your notes data as a backup if you want to move it between browsers or sessions.',
    ],

    /* Sending: src/core/remote.ts sendLetter; server/crypto.ts newLetterId; vercel.json headers. */
    sendingHeading: 'Sending a note',
    sending: [
      'Sending a note to someone uploads a copy of it to a private storage bucket and gives you a unique, unindexed URL. Anyone with this link can open the note unless you choose to passcode protect it. Again, drafts stay local in your browser until you choose to send or update the note.',
    ],

    /* Passcodes: src/core/e2ee.ts (PBKDF2 + HKDF + AES-GCM); server/crypto.ts (scrypt); server/handler.ts (atomic lockout). */
    passcodeHeading: 'Passcodes',
    passcode: [
      'Notes can be passcode protected if your note contains personal information that you’d only want the receiver to see. Passcode-protected notes are end-to-end encrypted in your browser before they’re uploaded, so not even the server can read their text or photos.',
      'Your passcode never leaves your browser—only a derived key hash is stored on the server to guard against guessing. While a note is sealed, only the theme, sender name, and date sent are visible until the right passcode is entered. Your own browser (and any backup file you export) keeps your local draft and passcode so you can view or update it later.',
    ],

    /* Storage: server/letters.ts (meta, snapshot, assets); server/opens.ts; server/sweep.ts UNFINALIZED_TTL_MS. */
    keptHeading: 'What is kept, and for how long',
    kept: [
      'For every note that’s sent, the server keeps the text, photos, stickers, music choice, and details of when it was made, along with an anonymous count of how many times it has been opened (only visible to you). Sent notes have no expiration date. They stay up until you’ve chosen to take them down.',
    ],

    /* Songs: src/sound/itunes.ts, src/sound/PreviewPlayer.tsx, src/sound/providers.ts, and src/sound/metadata.ts. */
    songsHeading: 'Songs',
    songs: [
      'You can optionally choose to attach a song to a note, to give your recipient something to listen to as they read. If a song is chosen from a catalog search, a 30-second preview from Apple Music will play.',
      'If you paste in a YouTube or Spotify link instead, Little Notes will load that provider’s player in the browser. Nothing beyond the song’s details goes through our server.',
    ],

    /* Taking down: src/send/SendDialog.tsx takeDown; src/home/DeleteDialog.tsx; server/letters.ts deleteLetter. */
    takeDownHeading: 'Taking a note down',
    takeDown: [
      'Open the note and choose Send, then Take down, or delete it from your notes and choose Take down and delete. Either way, the link stops working and the server deletes the note and its photos.',
      'Deleting only your copy leaves the link live. Only the browser that sent a note, or one with its backup loaded, can take it down.',
    ],

    contributorsHeading: 'Contributors',
    contributorsBefore: 'Little Notes was created by ',
    creatorName: 'Davis Keene',
    creatorUrl: 'https://daviskeene.com',
    contributorsMiddle: ', and it’s open source. You can view the repo on GitHub ',
    repoLinkText: 'here',
    repoUrl: 'https://github.com/daviskeene/littlenotes',
    contributorsAfter: '.',
    copyright: 'Little Notes © 2026',
  },
} as const;
