# White Rabbit: questions and answers

[Français](FAQ.fr.md)

## Before you start

### What is White Rabbit?
A group chat that you run on your own computer or server. It has communities, channels, threads, forums, direct messages, voice, video and screen sharing. People use it in a browser or in a desktop app.

### Is it free?
Yes. You download the server and the apps for free, and nothing inside them is for sale.

### Can I try it without installing anything?
Yes. The [live demo](https://demo.mylinuxbox.eu/try) gives you a server of your own, with you as its SuperAdmin. It is erased at midnight, UK time. If it stays unused for a while, it can be erased earlier to make room for someone else.

### What do I need to run a server?
A computer with Windows, Linux or macOS, or Docker. It has to stay on while people use the chat. To let people in from the internet, you also need a domain name.

### How many people can use it?
It depends on your computer and your internet connection. The server check measures both and recommends a number. Calls work well for up to about 8 people at a time.

### Which languages does it speak?
English and French. Each person chooses in **Settings > Account > Language**.

## Accounts

### Why is there no email or password?
White Rabbit doesn't need them. When you sign up, you get a random account number, and that number is all you need to sign in.

### I lost my account number. Can I get it back?
No, nobody can recover it, not even the person who runs the server. Save it when you create the account, because it is shown only once. If you run the server and lost the SuperAdmin's number, the command `./white-rabbit owner` makes a new SuperAdmin.

## Privacy

### Can the person who runs the server read my messages?
No. Messages, files and calls are encrypted on your device, and only the people who can see the channel get the keys.

### What can they see, then?
They see who writes, when and in which channel, who is in which community, and the names of communities and channels. They also see the internet address you connect from, although White Rabbit doesn't store it. Sounds added to the soundboard are not end-to-end encrypted.

### Has the encryption been checked by experts?
It uses the Matrix project's encryption library, unchanged. The way White Rabbit uses that library has not been independently audited.

### Is the browser as safe as the desktop app?
The desktop app is safer. In a browser, the page comes from the server each time, so a dishonest operator could change it. The desktop app only runs its own copy.

### Why can't new members read older messages?
They don't have the keys to them. A channel can allow it for messages written after you turn on "New members can read earlier messages".

## When something doesn't work

### Nobody can join from the internet. What should I check?
Press the shield button and open **Address**. That page tests each port and shows what is blocked: the program, the computer's firewall or the router. Most of the time, the router has to forward the ports to your computer.

### Messages work, but calls don't connect. Why?
Calls use their own port, UDP 3478 for the first server. Open it in the firewall and forward it in the router.

### Windows or macOS warns me about the app. Is that normal?
Yes. The apps are not signed with a paid certificate, so the system shows a warning the first time. Only download them from the [releases page](https://github.com/lapintong/white-rabbit/releases).

### How do I update my server?
Press the shield button and open **Updates**. One press makes a backup, installs the new version and restarts the server. If the new version doesn't start, the old one comes back.

### How do I make a backup?
Stop the server and copy its whole folder. Keep the copy private, because it can hold your certificate's key.

### Where is the manual?
In the app. Press your name at the bottom left and choose **Manual**, or type a word in the search box at the top. People who help run the server find an admin manual there too.

### Where can I report a bug or ask something else?
Open an issue on [GitHub](https://github.com/lapintong/white-rabbit/issues). The [full guide](https://github.com/lapintong/white-rabbit#readme) explains every feature.
