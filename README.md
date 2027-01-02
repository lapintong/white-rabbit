# White Rabbit

Group chat you host yourself, with end-to-end encryption. Communities, channels, roles, threads, direct messages, voice, video and screen sharing, in the browser or in a desktop app.

Website: [mylinuxbox.eu](https://mylinuxbox.eu/white-rabbit.html)

## Try it on your own computer

Get a server download for your system, unpack it and start `start-server.cmd` (Windows) or `./start-server.sh` (Linux, Mac). Or, from this repository, with [Node.js](https://nodejs.org) 22.13 or newer:

```
npm ci
npm start
```

The server's process is called `whiterabbitserver`. In the Windows Task Manager, look under Details: the Processes tab shows the program's signed description, “Node.js JavaScript Runtime”.

The first time, the server shows a setup link. Open it once to create the **SuperAdmin** account, which runs the server. There is no email, phone number or password: you get a random account number, and that is all you need to sign in. Save it, because nobody can recover it for you.

Next, setup shows the **address** that people type to join, and can test whether the internet reaches it. A real test needs someone outside, so White Rabbit first tells you which website takes part (ifconfig.co) and what it learns, and only goes ahead when you allow it. You can also test with a phone that has Wi-Fi turned off, without any website. If people can't get in, your whole screen turns red and shows the cause and the steps to fix it. Other people don't see that.

Then comes the **server check**. It measures the computer, and your internet connection if you allow it, and recommends how many people the server can take, which video quality and codecs to use, and whether 4K fits. One click applies the recommendation. The speed test contacts Cloudflare, so it only runs when you press the button. You can type in your speeds instead. Repeat the check whenever you like behind the shield button, or run `./white-rabbit check` (add `--no-internet` to leave out the speed test).

Your server starts with one **community**, which has a text and a voice channel called Welcome. You can rename all of it. To let someone in, press **Invite people** at the top of the community and send them the link.

If you missed the link, `./white-rabbit owner` shows it again (`npm run servers -- owner` in this repository, `docker compose logs` with Docker). The same command makes a new SuperAdmin if the first one's number is lost.

## Let other people in

White Rabbit refuses to accept connections from a network without encryption, and browsers only allow encryption keys, microphones and cameras on `https://` addresses. So you need a domain name that points to your public address, and one of the setups below. Then follow [Ports, firewall and router](#ports-firewall-and-router).

### With Docker

The image runs on Linux, and on Windows and Mac through Docker Desktop. Certificates are handled for you. From this repository:

```
DOMAIN=chat.example.com docker compose up -d
```

In PowerShell, run `$env:DOMAIN="chat.example.com"` first, then `docker compose up -d`.

Calls through Docker Desktop on Windows and Mac haven't been tested. If they don't connect, use the normal download on those systems, or Docker on Linux.

### Without Docker

1. Start White Rabbit and sign in as SuperAdmin.
2. Press the shield button, open Address and enter your domain name. The steps on that page cover the rest. For a server without a screen, set `TRUST_PROXY=1` and `DOMAIN=chat.example.com` in `config.env` instead.
3. White Rabbit then offers to install [Caddy](https://caddyserver.com), the web server that adds https, and sets it up if you agree. It runs as long as White Rabbit does, for all servers on the computer. In a terminal, the same offer comes when you start a server with a domain name, or with `white-rabbit caddy`. On Linux, using ports 80 and 443 needs an administrator once, and the page shows the command if the system didn't ask.

There are three kinds of certificate. The app explains them and only starts after your yes:

- **Let's Encrypt, checked over the web.** The usual one. Outside port 443 or 80 has to lead to this computer.
- **Let's Encrypt, checked through DNS.** For when ports 80 and 443 are blocked or belong to another server. White Rabbit uses [lego](https://go-acme.github.io/lego/) to put a short-lived entry into your DNS. It works with ZoneEdit, Duck DNS, Dynu, deSEC, FreeMyIP, IPv64, ClouDNS, Cloudflare, DigitalOcean, Gandi and Hetzner, but not with No-IP or FreeDNS (afraid.org), and needs an access token from them. The token is stored unencrypted in `dns.json` in the server's data folder, because the certificate is renewed every few weeks, and it can change your DNS entries. To see whether the entry has arrived, lego asks this computer's name servers. On Windows it asks Cloudflare's (1.1.1.1), which see the domain name.
- **Self-signed.** Nobody else is involved, but every browser warns people, and someone in between could pose as your server. The desktop app shows the certificate's fingerprint once, to compare with the one under Address, and then only accepts that one.

github.com sees the server's internet address when Caddy or lego is downloaded. White Rabbit only runs the exact versions it was tested with. Let's Encrypt learns the domain name and address. All its certificates are listed in public logs, so anyone can find out that your domain name exists.

**Other ports than 80 and 443** are under the domain name on the Address page. With 8443, people type `https://chat.example.com:8443`. The ports table, firewall, router and internet test follow your choice.

To use a Caddy of your own instead, run `white-rabbit network`, which writes a `Caddyfile` and shows the command to start Caddy with it.

### With your own certificate

Set `TLS_CERT`, `TLS_KEY`, `DOMAIN` and `PORT=443` in `config.env`. Only TLS 1.3 is accepted.

All settings are explained in [`config.example.env`](config.example.env). Copy it to `config.env` to change something.

## Who can do what

| | Server assistant | Server manager | SuperAdmin |
| --- | --- | --- | --- |
| Approve newcomers, handle reports, delete messages, kick, ban | yes | yes | yes |
| Name server assistants and managers | | yes | yes |
| See the report of everyone with who invited and who approved them, and the audit log. Both can be saved as CSV. | | yes | yes |
| Take away a server manager's role, change the server's name and logo, server settings, ports, relay, 4K streaming, file size, and limits on codecs, resolution and frame rate | | | yes |
| Say who may create a community, set limits for each, suspend or delete one | | | yes |
| Largest file | 500 MB, or less if the SuperAdmin lowers it | 2 GB | no limit |

Members have the same file limit as server assistants. Staff find all of this behind the shield button at the top left, in the **Server administration**. These are roles on the **server**. They can also be changed from a person's menu, under **Roles**, where the server role stands above the line and the community's roles below it. Server roles give no power inside a community, and they never open private channels or direct messages.

Communities have **roles** instead. Every page says at the top whether it is about the server or about one community, a profile shows the two in separate blocks, and the right-click menu of a person only holds what belongs to the community. **Permissions** in that menu opens a window that groups the permissions and says which role gives each one.

### One server, several communities

A server hosts as many communities as you like. Each has its own owner, members, channels, roles and permissions, and its admins can't change anything about the server. People only learn about the communities they are in.

- **Who creates them.** The SuperAdmin, and whoever they allow under **Server administration > Communities**: with an invitation link for someone new, or with "Let them create a community" under People. One invitation is for one community unless you choose more.
- **Limits.** For each community the SuperAdmin can limit the members, the storage, the largest file and the resolution and frame rate of streams. Its own admins can set lower limits in the community's settings, and not higher ones.
- **What the SuperAdmin sees** of a community they aren't in is its name, its owner, and how many members and how much storage it has. They can suspend or delete it.
- **Let me join any community** is a switch for the SuperAdmin, off at first. With it they can join any community with the rights of an admin. Its admins get a message each time, it goes into the community's audit log, and everyone sees them in the list of members. Private channels still need an invitation from inside, and direct messages stay closed. Turning it off ends the visits.
- **Coming from version 1.0?** Moderators and admins of the server had power in the communities they were in. They keep it there through ordinary roles called Moderator and Admin. Version 1.1.1 asks the community's owner once whether to merge these into roles that exist already, to delete them or to keep them. From 1.1.2 on, **Merge or remove** beside such a role in the community's settings does the same at any time.

**Joining and bans.** New people need an invite link, and then a server assistant approves them. Until then they see nothing. A ban signs the person out, cancels their invites, and can send everyone they invited back for approval. Newcomers can't send files, invite others or write to strangers for the first day. No email, phone number, internet address or device is recorded to recognize someone. A banned person can still talk somebody into inviting and approving a new account, but it shows who did. The SuperAdmin can change all of this under General, up to a fully open server.

**Reports** say which message and why. Staff read it only if they can open that channel, because the server can't read it.

**Codec and quality limits** are followed by the White Rabbit apps. The server can't check them, because calls are encrypted between people. It does refuse cameras and streams when they are turned off.

## Names and logos

**The server.** The SuperAdmin opens the messages page with the top button on the left, presses the server's name and chooses "Change name and logo". It is also under General behind the shield button. The logo then replaces the picture on that top button. It also shows on the sign-in page, so anyone who opens the server's address can see it.

**A community.** Right-click its button on the left, or press its name, and choose "Change name and logo". The community's owner, and roles that manage the community can do this.

Everyone sees the new name and logo right away. PNG, JPEG and WebP pictures are cut to a square that you can move and resize first. GIFs are used as they are, up to 1 MB for the server and 8 MB for a community.

## Channel list and button order

**Categories and separators.** People who may manage channels press **Add to this list** below the channels, and add a channel, a named category or a separator. A separator is a line, with or without words. Drag channels, categories and separators to where you want them, or right-click one for **Move up**, **Move down** and more. Everyone in the community sees the same list. Names of categories and separators can be read by whoever runs the server, like channel names. Deleting a category keeps its channels.

**Your buttons on the far left.** Drag the buttons of your communities into the order you like, or right-click one and choose **Move up** or **Move down**. In the desktop app, the top button of each server moves that whole server. The order is your own: it stays on this device, and nobody else sees it.

## Polls

The poll button next to the message box adds a poll to a message, in text channels and in forum topics and posts. A poll has 2 to 10 answers, allows one or several choices, and can close by itself. Everyone who can read the channel can vote, change their vote or take it back until the poll closes. The person who asked and moderators can close it early. There are no polls in direct messages.

**Who can create polls.** Admins and the community's owner can, and everyone whose role has the permission **Create polls**. Tick it for a role in the community's settings, or for one channel or forum in the channel's permissions. To allow one person, right-click their name and tick it under **Permissions**.

**What stays private.** Everyone sees only the totals, never who chose what. The question and the answers are end-to-end encrypted, so the server counts votes for codes that it can't read. It stores who has voted, so that nobody votes twice, and the votes, but not which vote is whose. This has limits:

- Someone who changes the server's software, or watches it while votes come in, could link a vote to a person. They would still see only a code, unless they can also read the channel.
- With few voters, the totals can give away what someone chose. If all three people chose the same answer, everyone knows.
- Only the device you voted with remembers your vote. On another device you see that you voted, but you can't see or change your choice there. Signing out forgets it too.

People need version 0.9.1 or later of the app to see polls and separators properly.

## Calendar

A calendar is a channel type like the forum. People who may manage channels add one with **Create channel > Calendar**. Everyone who may write in it can add events, and everyone who sees it can answer.

- **Events** have a title, a start and an end or whole days, a place, a description and a color. They can repeat every day, week, two weeks, month or year, until a last date if you like, and single dates can be cancelled. Times are shown in each person's own time zone.
- **Invitations.** Invite up to 100 people, or everyone who sees the calendar. They get a notification, and again when the date, time or place changes or the event is deleted. The answers are Going, Maybe and Can't go, for each date of a repeating event.
- **Reminders** come from your own app, 15 minutes before unless you choose something else with the clock button. White Rabbit has to be open for that.
- **Other calendar programs** can open an event that you save as a file (.ics). That file isn't encrypted.

Events and answers are **end-to-end encrypted**. The server can read who added an event and when, who is invited by name, and who answered, but not the event, its date or the answers. In the channel's permissions, "Send messages" stands for adding events. People need version 1.0.0 or later of the app.

## Silence and mute

- **The menu of a person** opens with a right click on a name or picture anywhere in the app. It has a volume for that person, which only you hear, and a box that sends them a direct message. Whoever may manage roles also finds **Roles** and **Permissions** there, to give or take one with a click, and **Moderation** holds the tools that you may use.
- **Moving people between voice channels.** Drag someone in the list onto another voice channel, or right-click them and choose **Move to**. It needs the permission **Move members between voice channels**, which no role has at first. People with the same highest role, or the same permissions, can move each other. Otherwise only the one with the higher role can. Nobody can be moved into a channel that they couldn't enter themselves, and the SuperAdmin is only moved by the roles and people they chose in their own profile, under **Others may move me between voice channels**. The person moved hears a sound and sees who did it. Their microphone stays as it was, and their camera and stream stop. Moves are in the audit log.
- **AFK channel.** Tick **AFK channel** in the settings of a voice channel and choose a time. Whoever doesn't speak for that long is moved there by their own app, and nobody's microphone works in it. People who share their screen or watch a stream stay where they are. A community has one AFK channel or none.
- **Mute for me.** Right-click anyone, whatever their rank, and choose **Mute for me** to stop hearing their voice and soundboard. It is only for you and only on this device, and they aren't told.
- **Silence.** Moderators and admins can right-click a member with a lower rank and choose **Moderation > Silence…**. Voice and written messages are separate choices, for 10 minutes up to a week or until someone lifts it. The person sees that they are silenced, and it is in the audit log. It covers one community and not direct messages. In a call the other apps stop playing a silenced voice, because the server can't look into encrypted calls.

## Direct messages

The top button on the left opens your direct messages and friends. Your conversations are listed with the newest first. When someone writes to you, their picture also appears under the top button with the number of unread messages, wherever you are in the app, and one press opens the conversation.

"Find or start a conversation" searches your conversations, friends and the people in your communities. Right-click a conversation to mark it as read, mute it or close it. A closed conversation comes back with its messages when someone writes again. Next to a conversation with one person you see their profile, which the person button at the top hides.

## Several servers on one computer

Each server has its own name, address, ports, accounts and data. Nothing is shared between them. In the server download, run these in its folder. In this repository, write `npm run servers --` instead of `./white-rabbit`. On Windows, write `white-rabbit.cmd`.

```
./white-rabbit add friends --domain friends.example.com
./white-rabbit add club --domain club.example.com
./white-rabbit start            # runs all of them
./white-rabbit list             # names, ports and addresses
./white-rabbit network          # ports to open and forward, step by step
```

`add` picks ports that are free. Settings are in `servers/<name>/config.env` and data in `servers/<name>/data`. If one server crashes, it is started again and the others keep running.

With Docker, use [`docker-compose.several.yml`](docker-compose.several.yml), which runs two servers and says how to add more.

## Ports, firewall and router

| Port | For | How many |
| --- | --- | --- |
| TCP 443 | the app and messages, encrypted | one, shared by all servers behind Caddy |
| TCP 80 | getting the certificate | one, shared |
| UDP 3478, 3479, … | calls, encrypted | one for each server |

Calls need their UDP port. If it is closed, messages work but calls don't connect.

Without Caddy, each server needs its own TCP port instead of 80 and 443. Ports 8080, 8081 and so on are only used inside your computer. Don't open them.

The page behind the shield button, under **Address**, shows each port with its status: whether the program runs, whether this computer's firewall and your router let it through, and whether the internet reaches it. Two buttons open what is closed, after you agree:

- **Firewall:** the system asks for administrator rights on the screen of the computer that runs the server.
- **Router:** if it accepts UPnP, White Rabbit asks it to forward the ports, and renews that while the server runs. If it doesn't, the page lists what to forward by hand.

Without a browser, `white-rabbit ports` shows the same table and asks the same questions. The server also asks once when you start it in a terminal and a port is closed. Nothing is opened without a yes.

`white-rabbit network` prints this for your own setup, with your computer's address and the exact commands filled in:

1. **Fix the computer's local address.** In your router's DHCP settings, reserve its address, for example 192.168.1.20.
2. **Forward the ports in your router.** The setting is called NAT, port forwarding or virtual servers. Forward each port above to the same port number at the computer's local address. On a rented server there is no router, so open the ports in the provider's firewall.
3. **Open the computer's firewall.** `white-rabbit firewall --apply` does it with administrator rights, on Windows, on Mac, and on Linux with ufw or firewalld. Leave out `--apply` to only see the commands, and use `--remove --apply` to undo them. Docker opens its ports on Linux by itself.
4. **Point the domain name at your public address,** with an A record at the company where you bought it.
5. **Check it from outside,** with the test under Address, or on a phone with Wi-Fi turned off.

If your router's internet address starts with 10., 192.168., 172.16 to 172.31, or 100.64 to 100.127, your provider shares it between customers and forwarding can't work. Ask for a public address, or use a rented server.

## Desktop apps

The Windows, Linux and Mac apps in `desktop/` carry their own copy of the client and ask for your server's address on first start.

**You can be on several servers at once.** Press the plus button and enter another server's address or an invite. All your servers stay connected and share one column on the left, with their unread counts. Each has its own account, keys, friends and messages, and no server learns about the others. You can be in one call at a time. In a browser, every server opens in a tab of its own, because a page that held the keys for several servers could be changed by any one of them.

Build an app for the system you are on:

```
cd desktop && npm ci && npm run dist
```

The "Build downloads" workflow in the Actions tab builds all of them, and the server downloads, and puts them on the [Releases page](https://github.com/lapintong/white-rabbit/releases) with checksums. They are not signed with a paid certificate, so Windows and macOS show a warning the first time they are opened.

## Manual and search

The app has a manual of its own, in English and French, with a chapter for those who run a community. Open it with a press on your name, then **Manual**, from the sign-in page, or with the question mark beside the name of a settings page, which opens the topic for that page. People who help run the server also find the admin manual there. It is in English and names the French buttons too.

**Show me** under a topic opens the right page and points at the button.

**The search box at the top** finds three things while you type: topics of the manual, settings that you may open, and messages. Enter opens the first result. Shift+Enter, or the last line, searches the messages of the whole community, or of the open conversation. `from:username`, `in:channel` and `has:file` narrow that down. It forgives accents and small typos. All of it happens on your device, and the server doesn't learn what you look for.

The texts are in `client/js/manual/`. `node scripts/manual.js <folder>` writes them as Markdown, for a website.

## What is protected, and what isn't

Message text, attachments (names included) and call setup are encrypted on your device, and only the people who can see a channel get the keys. Calls are encrypted between the participants. The cryptography is the Matrix project's [matrix-sdk-crypto](https://github.com/matrix-org/matrix-rust-sdk) library, unmodified (Olm and Megolm, with cross-signed devices). White Rabbit's own use of it has not been independently audited.

Whoever runs the server **can't** read messages or files. They **can** see:

- the pseudonym and username of each account, who is in which community and channel, who writes when, and who is mentioned
- the internet address each person connects from (White Rabbit doesn't store it)
- who invited and who approved each account, which server managers see too
- names and topics of communities, channels and threads, names of categories and separators, names and descriptions of forum sections, the banner of a forum and the names and style of its levels, profiles with their tags, avatars, logos and custom emoji
- which forum topic a post belongs to, and which topics are pinned or locked, but not their titles
- links that people post in channels and forums, for a moment, if link previews are on. It keeps no record of them. See [Link previews](#link-previews)
- pictures above the channels of communities and of the server, and templates that people add to the server, with their picture if they included it, and who added them
- sounds that people add to the soundboard, with their names and who added them, but not who plays which sound in a call
- which messages hold a poll, how many answers it has, who has voted and the totals per answer, but not the question, the words of the answers or who chose what
- who added an event to a calendar and when, who is invited by name and who answered, but not the event, its date or the answers
- which emoji people react with, which messages are pinned or replied to, and the size of files

Also good to know:

- **The browser version trusts the server for its code.** A dishonest operator could serve a changed page that leaks keys. The desktop app doesn't have this weakness, because it only runs its own copy.
- **People in a call don't see each other's internet address,** because calls go through a relay that is built into the server. The relay only passes on encrypted packets. It uses the server's bandwidth, and the SuperAdmin can switch to direct calls under Network, which saves that but shows the addresses.
- **A lost account number can't be recovered.** It signs you in and unlocks your messages. The server only stores a hash of a secret derived from it, never the number. Your devices don't keep it either, so your profile can't show it: you see it once, when the account is created, with buttons to copy and download it.
- **Pictures and phone videos lose their hidden location and camera data** before they are sent (JPEG, PNG, WebP, MP4 and MOV). The app warns you about kinds it can't clean, such as HEIC. Other files are sent as they are.
- **New members can't read earlier messages.** A channel can allow it from the moment you turn on "New members can read earlier messages", and someone who has the keys must be online.
- **Search runs on your device,** because the server has nothing it could search.
- To be sure nobody is in between, compare safety codes: right-click a person and choose "Verify security keys".

## Link previews

When someone posts a link in a text channel or a forum, a card with the page's title, its first lines and a picture appears under the message. The **server** fetches the page for the sender's app, which then encrypts the preview with the message. So those who read it contact nobody, and the site sees the server's internet address instead of yours.

This means that **the server learns these links**. It fetches them, passes the result on and keeps no record. The rest of the message stays unreadable to it. There are no previews in direct messages, so the server never learns a link from there.

- **For your own links:** turn off **Previews for links I post** under Settings, App.
- **For the whole server:** the SuperAdmin turns off **Link previews** under **General**.

The server only fetches public addresses on the usual web ports, never ones inside its own network, and stops at pages and pictures that are too large or too slow. The picture is checked and made smaller on the sender's device.

## Shortcuts and Stream Deck

**Keyboard shortcuts** are under Settings, Shortcuts. Every action can have a key or a combination: microphone, sound, camera, leaving a call, the soundboard and each of its sounds, going from channel to channel and more. A few have keys from the start, and **Reset all** brings those back. In the desktop app, a switch beside each makes it work while another program is in front, such as a game. Only these combinations are registered with your system, so White Rabbit doesn't see what else you type. In a browser they work while its tab is in front.

**Stream Deck.** The desktop app for Windows and Mac works with Elgato's Stream Deck, with its software in version 7.1 or later. The **Send to Stream Deck** button is under Settings, Shortcuts, and in the soundboard. Known problem: some keys and dials can keep showing the white rabbit instead of their own picture. They still work, and restarting White Rabbit brings the pictures back. Version 1.1.3 will fix it.

1. Press **Send to Stream Deck** and **Install the plugin**. The Stream Deck software asks whether to install it.
2. White Rabbit asks whether to let the Stream Deck in. Press **Allow**.
3. Press **Show on the Stream Deck**. The first time, the Stream Deck software asks whether to install the White Rabbit profile.

Each model starts with a layout of its own. On the Stream Deck + the keys mute your microphone and the sound, leave the call, open your sounds, share the screen, start the camera and open White Rabbit. Its dials set the volume of your microphone, of White Rabbit, of one person in the channel and of the soundboard. Press a dial to mute, to go to the next person or to stop a sound. The touch strip shows the names and levels. Larger models have more actions, and keys for your sounds.

To change a key or a dial, click it in White Rabbit's Stream Deck window and choose what it does. You can also drag a **White Rabbit key** or **White Rabbit dial** into any profile of your own in the Stream Deck software. **Send to Stream Deck** in the soundboard lets you choose which sounds get a key. They play while you are in a voice channel.

The plugin talks to the app on the same computer only, through a pipe that belongs to your user account. It opens no network port, so neither websites nor other computers can reach it, and it gets nothing before you allow it. The keys show the names of sounds and of the people in your voice channel, which the Stream Deck software can see. **Disconnect** in the same window ends it.

## Calls and streaming

Voice uses Opus. Video uses the best codec your graphics card can encode (AV1, H.265, VP9 or H.264), or VP9, VP8 or AV1 in software. Everyone sends their sound and picture to each of the others, through the server's relay, which works well for up to about 8 people.

You can stream your screen with or without your microphone, up to 2K (1440p) at the highest rate your screen and browser reach. The SuperAdmin can allow 4K under Streaming. It is off at first, because one viewer of a 4K stream can need about 40 Mbit/s from the server. The app says what a quality needs before you start, shows what is really being sent, and tells you when your device or connection can't keep up. Sharing the computer's sound works in Chrome and Edge, depending on the system, and in the Windows desktop app.

**Fast scenes stay smooth.** When a scene needs more than the connection or the computer can give, the app shrinks the picture for a while instead of leaving out frames, separately for each viewer. "Text and detail" keeps the full size instead. Viewers see a stream about a tenth of a second late, which evens out what arrives unevenly.

**Hardware encoding** is on by default. It leaves the processor to the game. You can turn it off in the streaming options, for example if a driver causes picture errors. Browsers have no real switch for it, so the app then picks a codec that the graphics card can't encode. While you stream, your picture says whether the graphics card or the processor does the work. If a game keeps the graphics card fully busy, limit the game's frame rate a little, because the stream needs a share of it too.

**Find the best settings** measures how fast you and your server reach each other and fills in the resolution and frames. It takes about 6 seconds, contacts nobody but your server, and keeps nothing. It can't measure each viewer's own connection.

**Direct to viewers** skips the server's relay for one stream, which can be faster and spares the server's connection. It gives up some privacy: you and every viewer who accepts see each other's internet address. So you confirm it for each stream, and each viewer is asked too. Those who decline stay on the relay. With those who accept, the direct connection lasts until one of you leaves the call. The stream stays end-to-end encrypted either way.

If 2K or 4K is greyed out, the server's limit is lower. The SuperAdmin raises it under Streaming.

**When you watch a stream,** the slider on it sets how loud its sound is, from silent to 200%. Only you are affected, the person's voice keeps its own volume, and the app remembers your choice for each person. The number beside the name is how many frames arrive per second right now. It drops when little moves on the screen. The X stops watching: you stay in the call, and the stream is no longer sent to you, which saves bandwidth. “Watch stream” on the person's tile brings it back.

### Voice settings

Under Settings, Voice:

- **Volume** of your microphone and of everything you hear, up to 200%.
- **Voice activity** opens the microphone when you speak. The sensitivity follows the noise of your room, or you set it yourself. At the far left the microphone is always open.
- **Push to talk** opens it while you hold a key or an extra mouse button, and a moment longer if you want. Calls also show a button to hold, for phones. In the desktop app the key also works while a game or another app is in front:
  - Systems can only report all keys for this, not a single one. White Rabbit listens only during a call with push to talk on, ignores every other key at once, and never stores or sends any. You can turn it off.
  - A Mac asks you to allow it under Privacy & Security, Accessibility.
  - On Windows, it doesn't work while a program that runs as administrator is in front. On Linux with Wayland, many apps keep their keys to themselves.
- **Test the microphone** plays your voice back to you, with all of these settings. Others in a call don't hear the test.
- **Reduce background noise:** strong, light or off. Calls have a button for it too.
  - Strong is the default. It removes keyboards, mouse clicks, creaking doors, breathing and fans, also while you speak. It delays your voice by about 0.07 seconds and used about a quarter of one processor core on our test machine. If your device is too slow for it, the app says so and switches to light.
  - With strong, a slider sets how much is removed. You can move it during a call or a microphone test and hear the difference at once.
  - **Record your voice** for up to a minute and play it back with the slider at different levels. The recording is kept in memory on your device only, and is gone when you leave the voice settings. A call doesn't hear you meanwhile.
  - Light is the browser's own filter, for steady sounds like a fan.
  - No filter here can tell your voice from other voices, such as a TV. **Ignore quieter voices** keeps those out while you are silent, as long as they are clearly quieter than you. While you speak, they are heard too.
  - Strong uses the open source DeepFilterNet3, which is included in the app and contacts nobody. In a browser, its first use loads about 12 MB from your server.
- **Echo cancellation and even loudness** can be turned off one by one.

All of it happens on your device. Sound that the settings hold back is never sent.

### Sounds

You hear when someone joins or leaves your call, when you mute, deafen or press the talk key, when a stream starts or ends, when someone stops or resumes watching your stream, and when you are mentioned. Under Settings, Sounds, you can turn each one off, listen to it, or replace it with your own file. One switch at the top turns off everything.

All of them are original, including the ringing (“puru puru puru”) and answering (“gatcha”). Your own files stay on your device. Sounds come from the speaker you chose for calls.

### Camera and backgrounds

The camera button shows a preview first, where you choose the camera, its quality (480p, 720p or 1080p at 15, 30 or 60 frames, within the SuperAdmin's streaming limits) and what is behind you: nothing, a blur, a strong blur, one of 18 drawn scenes or your own. The picture button beside it changes all of this during a call, and the others see the change when you press Apply. The same choices, with a camera test, are under Settings, Video. There you can also turn off the preview and the mirrored view of yourself.

Your own background can be a PNG, JPEG, WebP or GIF picture, or an MP4 or WebM video, of up to 25 MB, and you can keep 20. You can zoom and move it. It stays on your device, and in the desktop app on the server where you added it.

**Your room never leaves your device.** The app finds you in the picture and replaces the rest before anything is sent. If it can't, for example because the graphics support is missing or a background was deleted, the camera stays off instead of showing the room. **Edge around you** decides how tightly the outline follows you: to the left it hides more of the room, to the right it keeps more of you and of what you wear, such as a headset. The edge isn't perfect: things you hold, fast movements and poor light can let bits of the room through, and a dark chair behind dark clothes may still show. This uses the part of Google's open source MediaPipe that finds people, in version 0.10.35. It is included in the app and contacts nobody. **Don't update it to version 1.0 or later without a closer look: those report usage to Google.** The first use loads about 11 MB from your server in a browser. The desktop app has it already.

The scenes are our own drawings, made by `scripts/backgrounds.js`. Four are inspired by Diablo IV, Elite Dangerous, DCS World and Grand Theft Auto VI, and hold no artwork or logos from them, for the reasons under [Your own look](#your-own-look).

## Soundboard

The note button in a call opens the soundboard. Everyone in the call hears what you play, also while you are muted. It starts with 12 sounds, and anyone can add more: an MP3, M4A, OGG, WAV or WebM file, with a name and an emoji. Added sounds are stored on the server and appear for everyone on it, in all communities.

People can delete their own sounds, and moderators can delete any and see who added it. Newcomers can't add sounds on their first day. Each person can add 50, and a server holds 500.

When you add a sound, you choose which part of the file to use: drag the two ends or the part between them, or type the times. A part is at most 10 seconds long, unless you tick “Allow more than 10 seconds”. The file can have up to 10 MB, and what is uploaded up to 2 MB. The cutting happens on your device, and the rest of the file never leaves it. A part of up to 10 seconds keeps its full quality, and longer ones are compressed if they need it. The 10 seconds are a rule of the app, not of the server.

The volumes in the soundboard are only for you. The slider at the top is for all sounds, down to silent, and the one under each sound for that sound alone, from silent to twice as loud, whoever plays it. When someone plays a sound, their app tells yours which one it is over the encrypted connection of the call, so the server doesn't learn it. For people with an app older than 0.7.2, only the slider at the top works.

**On a Stream Deck:** see [Shortcuts and Stream Deck](#shortcuts-and-stream-deck).

Added sounds are **not end-to-end encrypted**: whoever runs the server can listen to them. Playing them in a call is encrypted like your voice. Titles and other hidden details are removed from MP3, M4A and WAV files first.

## Forum

A forum is a channel with sections, topics and posts, shown in the middle of the window. People who may manage channels choose **Forum** when they create a channel, or **Community settings > Forum > Add a forum**. It can have any name, and a community can have several.

- **Sections and levels.** A new forum has two levels above its topics: Category > Sub category > Topic > Post. Those who manage the forum can have 1 to 5 levels and give each of them, topics and posts another name, under **Customise forum > Levels**. The menu (three dots) beside a section adds one inside it, changes it, moves it up, down or into another one, and deletes it. For every section you choose who starts topics there: everyone, only moderators, or nobody, for one that only holds other sections. Topics are never deleted along with a section, they move to another one.
- **Banner.** **Customise forum > Banner** puts a picture at the top of the forum. Choose a shape, zoom, and drag the picture to the part you want. It is cut and made smaller on your device, and fits every window.
- **Titles.** **Customise forum > Titles** sets the font, size, bold, italic, underline, strikethrough, capital letters, alignment, letter spacing, text color and background for the name of the forum, for each level and for topics. A single section can have a style of its own: choose **Change** in its menu. Everyone sees these, and colors are adjusted where someone's own look would make them hard to read.
- **Forums from 0.8.0.** Boards keep their names, topics and order, and stand at the top level. To group them, add a category and choose **Move into…** in the menu of each board.
- **Writing.** Topics and replies can have formatting, files, quotes, mentions and reactions. Posts have a preview and can be edited.
- **Pictures in the text.** Paste a picture, drop it or choose it, and it stands right there in the text. Drag it up, down, left, right or to the middle, and the text flows around it. Drag a corner to change its size. The buttons above a chosen picture do the same, as do the keys: the arrows move it, + and - change its size. On a phone every picture takes the full width, at its place in the text. People with an app before 1.1.1 see the pictures below the text.
- **Reading.** Sections and topics with new posts are marked. Long topics are split into pages, and every post has a number that links to it.
- **Moderation.** Moderators can pin, lock, move and delete topics, and delete posts.
- **Permissions.** Under **Community settings > Forum**, those who manage the community choose whether everyone, its moderators, its admins or only its owner may start topics, reply, attach files, moderate and set up the forum (banner, levels, titles and sections): once for all forums, or separately for one. People also need the permission from their roles in the community.
- **Look.** Forums follow the look of the app. The palette button in a forum gives it a look of its own, with another template, colors and background. It is only for you and stays on your device.

Titles, posts and files are **end-to-end encrypted** like messages. The server can read the names and descriptions of sections, the banner, the names of levels and the style of titles, so don't put anything private in them. It also sees who writes when and in which topic, and which topics are pinned or locked. New members can't read what was written before they joined, unless "New members can read earlier posts" is on for that forum. That covers posts written while it is on, and someone who has the keys must be online to pass them on.

## Watch2Gether

A Watch2Gether channel shows the website [w2g.tv](https://w2g.tv/en/) in the middle of the desktop app, to watch videos together. Create a channel and choose **Watch2Gether**. Then open a room on the site and post its link in a channel, so that others can paste it into the bar at the top. Each person opens the site on their own, because White Rabbit doesn't pass on what you do there.

w2g.tv isn't part of White Rabbit, and the app says so before it opens. The site and the video sites it uses see your internet address and what you watch. It shows advertising, and its chat isn't end-to-end encrypted. The app keeps it apart: it can't reach your messages, keys, microphone or camera, and only pages of w2g.tv open there. Other links open in your browser. The site keeps running while you look at other channels, until you close it.

In a web browser, a button opens the site in a new tab, because it doesn't allow browsers to show it inside another page.

## Pictures above the channels

The strip above the channel list can show a picture. There are three, and the first one that is set is shown:

1. **The community's.** Whoever manages a community sets it in its settings, under Overview.
2. **The server's.** Server managers and the SuperAdmin set it behind the shield button, under General. It also shows in direct messages.
3. **Your own.** Choose it in **Change the look**, under "Scene above the channels". It belongs to your look and stays on your device. The desktop app shows it on all your servers, a browser only on the server where you chose it.

Without any of them you see the drawing of your template. Nobody can switch off the pictures of the community and the server for themselves. The sign-in page keeps its drawing. PNG, JPEG and WebP pictures can have up to 20 MB and are cut and made small on your device. GIFs keep moving and can have up to 5 MB. They stand still for people who asked their device for less motion. Pictures of communities and of the server are not encrypted.

## Your own look

Everyone chooses how their own app looks: click your name, then **Change the look**. Start from a template (Classic, Wonder, Lagoon, Citrus, Ink, Old School, Lucky, Lucky-extra, Tibz, Zeltragh, Rupture, thirteen inspired by well-known games such as Diablo IV, Elite Dangerous and DCS World, or six video game styles, each in light and dark) and change colors, shapes, message style, font, text size and background while you see the result. Save it as your own template, and change or rename it whenever you like.

**Six with a theme.** Old School looks like the voice chat programs of the early 2000s and is inspired by TeamSpeak 2. Lucky is a caravan and a hedgehog at a campfire, Tibz an old camper van with curtains and red candles at the windows, and Lucky-extra green domes and minarets. Zeltragh is a town of cut-out paper in the snow, and Rupture a day of fishing under a rainbow, with pride. The drawings are our own. White Rabbit has nothing to do with TeamSpeak, and the name belongs to its owner.

**Games.** The templates inspired by real games use our own drawings, colors and free fonts, and hold no artwork, logos or fan art. The studios' fan rules cover things like fan sites and videos, not files handed out inside an app. White Rabbit isn't made or approved by those studios, and the names belong to their owners. To see official artwork or fan art, use a picture you have as your own background: it stays on your device.

**Sharing.** "Share with people here" offers two ways. "Send in a channel" posts a template to a channel or conversation, where others get a button to use it. It is an ordinary message, so it is end-to-end encrypted and only people who can read that channel see it. "Add to this server" puts it in everyone's look editor, under "From this server". That one is not encrypted. Everyone may add up to 10, newcomers after the same wait as for sounds, and a server holds up to 200. The SuperAdmin can change both numbers under General. You can replace and remove your own, and server assistants and managers can remove any. Whoever uses a template keeps a copy. Your own picture above the channels only goes along if you tick "Include my own picture". For someone on another server, copy the template as text.

Unless you share it, your look stays on your device. The server only learns a template that you add to it. A template only holds colors and choices. It can't run code or load anything from the internet, so using one from someone else is safe. Your own background picture isn't uploaded and isn't part of a template. The desktop app uses one look for all your servers, but a background picture only on the server where you chose it. The red screen that tells the SuperAdmin about a server nobody can reach stays red in every look.

## Languages

The app speaks English and French. It starts in the language of the browser or computer, and each person can choose another in **Settings > Account > Language**. The choice stays on the device, so the server doesn't learn it. In the desktop app it applies to all servers and to the menus.

The SuperAdmin can set French or English for everyone under **Server administration > General > Language for everyone**. The choice in people's own settings is then greyed out, and the sign-in page uses that language too. In the desktop app this only changes that server's page: other servers and the menus keep the person's own language.

Messages, names and channels are never translated. This guide, the server's window and the `white-rabbit` commands are in English.

To add a language, copy `client/js/lang/fr.js`, translate it and add its name to `LANGUAGES` in `client/js/i18n.js` and `server/settings.js`. `npm test` lists every text that is still missing.

## Files

Large files are encrypted and sent in parts of 16 MB, so they don't fill the memory, and a part that gets lost is sent again. The server refuses new files when its disk is almost full.

## Versions and updates

The server and the app have their own version numbers. The server options (shield button) show both at the bottom, and `white-rabbit version` prints the server's. Every [release](https://github.com/lapintong/white-rabbit/releases) holds a server and an app that were tested together.

### Automatic updates

**The server.** Press the shield button and open **Updates**. The first time, White Rabbit says what it contacts and asks for your yes. After that, one press on **Server Update** does everything: it looks for a newer version, fetches it, makes a backup of the program and the databases, installs it and starts the server again. When you open the app, it also looks by itself, at most once an hour, and offers what it finds.

- All servers in one folder are updated together, and everyone is disconnected for a moment. Accounts, messages, certificates and settings stay.
- If the new version doesn't start, the old one is put back, with the databases as they were.
- Everyone is told 5 minutes before, 1 minute before, and in the last 10 seconds. You can also choose to update right away, with 10 seconds of warning, or call it off.
- **Server managers can update the server** lets them use the button too. It is off until the SuperAdmin turns it on.
- **Automatic updates** installs each new version as soon as it is out, with the same warnings, also while people are there. The server then asks GitHub every 10 minutes. It is off until you turn it on.
- **Which versions?** decides between **Releases**, which are finished, and **Pre-releases too**, which come out early and may still have faults. The SuperAdmin chooses, and the choice covers the server and everyone's apps. Automatic updates never install a pre-release: someone who may update the server presses the button. A small “pre-release” label then stands next to the version. There is no way back to an older version, so after going back to releases the server keeps the pre-release until a newer release is out.
- With Docker it works the same way from version 1.0.0 on. The new version is kept in the data volume, and the container starts it from there, so the image itself only has to be rebuilt now and then for a newer Node.js. Get to 1.0.0 once [by hand](#update-a-server-by-hand).
- In a copy of this repository without Docker, the page shows the commands instead.

**The warnings are a notice from the server** on everyone's screen, not a message in a channel, because channels are end-to-end encrypted and the server can't write in them.

**The app.** The desktop app compares its version with its own server when it starts, and offers the update that belongs to that server. The button is under Settings, App. Your server fetches the file and passes it on, so GitHub never sees your users' addresses. On Linux with the .deb package, the system asks for an administrator's password. In a browser, reloading the page is enough.

**Why a server can't use this to slip in code.** Every release holds a list of its files, `update.json`, signed with a key that no server has. The app and the server only install files that are on such a list, unchanged, and newer than what they have. A dishonest server can hold an update back, but it can't change it.

Versions before 0.7.0 can't update themselves, so go to the newest version by hand once. Version 0.7.0 still asks for a GitHub access key, so update that one by hand too.

### Start with the computer

- **The server.** Turn on **Start this server with the computer** under **Server administration > General**, or run `white-rabbit autostart`. It covers all servers in the folder. On Linux with systemd it starts with the computer, on Windows, Mac and other Linux systems when you sign in. Turning it off, or `white-rabbit autostart --remove`, undoes it. Docker starts its containers by itself.
- **The app.** Turn on **Start White Rabbit with the computer** in the desktop app under Settings, App.
- **Closing the window.** In the same place, **When I close the window** says whether the cross quits the app, minimises it to the taskbar or leaves only its icon beside the clock. That icon turns green while the others can hear your own voice, and shows when your microphone or the sound is off. A right click on it mutes your microphone, mutes everything that White Rabbit plays so that you can listen to something else, leaves the voice channel, or quits. Muting the sound also mutes your microphone, which you can turn on again by itself. Some Linux desktops need an extension to show it; starting White Rabbit again always brings the window back.

### Update a server by hand

Your accounts, messages, certificates and settings stay when you follow these steps. The downloads never contain a `config.env` or a `data`, `servers` or `caddy` folder, so they can't overwrite yours. All servers in one folder are updated together.

**Windows**

1. Download the new `white-rabbit-server-…-windows-x64.zip` (or `-arm64`) from the [Releases page](https://github.com/lapintong/white-rabbit/releases) and extract it into a new folder.
2. Stop the server: press Ctrl+C in its window. If Windows asks “Terminate batch job (Y/N)?”, answer Y.
3. Copy your whole server folder to a safe place, as a [backup](#backups).
4. Open the extracted folder until you see `start-server.cmd`. Select everything next to it, copy it into your server folder, where your own `start-server.cmd` is, and choose to replace the files.
5. Start `start-server.cmd` again.

**Linux and Mac**

Download the new `white-rabbit-server-….tar.gz` for your system and stop the server with Ctrl+C. Then, in a terminal, with your own paths:

```
cp -Rp ~/white-rabbit-server ~/white-rabbit-backup
tar -xzf ~/Downloads/white-rabbit-server-VERSION-SYSTEM.tar.gz --strip-components=1 -C ~/white-rabbit-server
~/white-rabbit-server/start-server.sh
```

On a Mac, don't drag the new folder onto the old one in the Finder: “Replace” deletes the old folder with your data in it.

**Docker**

In your copy of this repository, with the same `DOMAIN` (and other variables) as the first time:

```
git pull
DOMAIN=chat.example.com docker compose up -d --build
```

In PowerShell, run `$env:DOMAIN="chat.example.com"` first, then `docker compose up -d --build`. For several servers, add `-f docker-compose.several.yml` after `docker compose`. The data is in Docker volumes and stays, unless you run `docker compose down -v`, which deletes it.

**From this repository, without Docker**

Stop the server, then run `git pull`, `npm ci` and `npm start`.

**Afterwards**

- Press the shield button. The new server version is at the bottom.
- In a browser, reloading the page is enough to get the matching app.
- The desktop app offers its update when it starts. If an app and a server don't fit together, the app says which of the two needs an update, and doesn't connect.
- If the new version doesn't work, stop it and start the backup folder instead. Whatever was written after the backup is missing there.

### Publish a release

Once, make the key that signs updates. In a server download's folder on Windows, run this in PowerShell (elsewhere, use `node` instead of `.\whiterabbitserver.exe`):

```
.\whiterabbitserver.exe -p "const k=crypto.generateKeyPairSync('ed25519');'PRIVATE '+k.privateKey.export({type:'pkcs8',format:'der'}).toString('base64')+'  PUBLIC '+k.publicKey.export({type:'spki',format:'der'}).toString('base64')"
```

Save the private part as a secret called `SIGNING_KEY` in the repository's [Actions secrets](https://github.com/lapintong/white-rabbit/settings/secrets/actions), and keep a copy in a safe place. Anyone who has it can sign updates, and without it installed copies have to be updated by hand again. The public part goes into `KEYS` in `server/release.js`. To change the key, publish one release that lists both.

To publish a release, raise the server version in `package.json`. If the app changed, raise it in `client/js/version.js` and `desktop/package.json` too. Write the patch notes in `client/js/notes.js`, in every language: the app shows them once after the update, and the workflow puts them on the release page. Then start "Build downloads". It refuses to run with an old number, or with an app that doesn't fit the server. To publish without waiting for a Mac at GitHub, untick "With the Mac files". "Add the Mac files" then builds them from the same code and adds them to that release. Until then, Mac copies are told that there is nothing for their kind of computer. Tick "As a pre-release" for a version that only servers set to **Pre-releases too**, and those who fetch it by hand, should get. Other servers look for GitHub's latest release, which a pre-release never is. To offer it to everyone later, untick **Set as a pre-release** on its page. When an update breaks older apps, raise `API` in `server/version.js` and `client/js/version.js`, and `OLDEST_APP`.

## Backups

Stop the server and copy its whole folder. Accounts, messages and files are in `data`, or `servers/<name>/data` with several servers, settings in `config.env`, and certificates in `caddy`. If you set `DATA_DIR`, `TLS_CERT` or `TLS_KEY` to a place outside that folder, copy that too. Keep the copy private: it can hold your certificate's key and the access token for your DNS.

With Docker, `docker compose stop` and then `docker compose cp white-rabbit:/data backup` copies the data, with `DOMAIN` set as usual.

## Development

`server/` is the Node.js server (one dependency, `ws`), `client/` is the web client (no build step), `desktop/` is the Electron app and `streamdeck/` its plugin for the Stream Deck.

```
npm test               # server
npm run test:e2e       # several people at once in a real browser
npm run test:desktop   # the desktop app, after npm run prepare-client in desktop/
node scripts/bench.js  # load test: people, messages a second, seconds
```

Third-party licenses are in `client/vendor/`.
