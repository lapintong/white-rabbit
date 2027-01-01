// The patch notes of this version, in both languages. They are shown in the app after an update, and scripts/notes.js
// puts the same text on the release page. Replace them with every release.
export const NOTES = {
  version: '1.1.0',
  en: {
    title: "What's new in White Rabbit 1.1",
    intro: 'A new menu on every name, clearer lines between a server and its communities, an AFK channel and three templates.',
    parts: [
      ['The menu of a person', [
        'Right-click a name or a picture anywhere in the app to open it.',
        'All moderation tools are together in one Moderation menu. It only shows the tools that you may use.',
        'Roles: tick a role to give it, untick it to take it away. You see the roles below your own.',
        'Permissions: admins can give one person a single permission without making a role for it.',
        'A volume bar sets how loud that person is for you. They are not told.',
        'A box at the bottom sends a direct message without leaving the page. It is end-to-end encrypted like every other.',
      ]],
      ['Servers and communities', [
        'One server hosts several communities, and the app now says so. Each has its own members, roles and permissions, apart from those of the server.',
        'The SuperAdmin decides who may create a community, and can send an invitation for just that. The person invited does not see the other communities.',
        'The SuperAdmin can limit the members, storage, file size and stream quality of a community. Its own admins can only go lower.',
        'With a switch that is off at first, the SuperAdmin can join any community. Its admins are told each time. Private channels still need an invitation, and direct messages stay closed.',
        'Admins and moderators of the server no longer have power inside communities because of that rank. Those who were members of a community when the server was updated got an Admin or Moderator role there instead.',
        'The rules for forums are now set by each community.',
      ]],
      ['Calls and messages', [
        'AFK channel: tick the box in the settings of a voice channel and choose a time. People who do not speak for that long are moved there, and nobody has a microphone in it. People who share their screen or watch a stream stay where they are.',
        'An @ button beside the message box shows who can be mentioned. Roles that you may not mention are greyed out, with the reason.',
      ]],
      ['The app', [
        'Choose what the closing cross does: quit, minimise to the taskbar, or minimise to the icon beside the clock.',
        'The icon beside the clock turns green while someone in your voice channel speaks.',
        'Settings have two buttons: Save keeps the page open, Save and close closes it.',
        'These notes show once after each update. You can open them again in the settings, under App.',
      ]],
      ['Templates', [
        'Zeltragh is new: a town of cut-out paper in the snow.',
        'Rupture is new: a day of fishing under a rainbow, with pride.',
        'The green template that was called Zeltragh is now Lucky-extra. If you use it, your look stays as it is.',
      ]],
    ],
  },
  fr: {
    title: 'Nouveautés de White Rabbit 1.1',
    intro: 'Un nouveau menu sur chaque nom, une séparation plus claire entre un serveur et ses communautés, un salon AFK et trois modèles.',
    parts: [
      ["Le menu d'une personne", [
        "Faites un clic droit sur un nom ou une image, n'importe où dans l'application, pour l'ouvrir.",
        'Tous les outils de modération sont réunis dans un seul menu Modération. Il ne montre que les outils que vous pouvez utiliser.',
        'Rôles : cochez un rôle pour le donner, décochez-le pour le retirer. Vous voyez les rôles placés sous le vôtre.',
        'Permissions : les admins peuvent donner une seule permission à une personne, sans créer de rôle.',
        "Une barre de volume règle le son de cette personne pour vous. Elle n'en est pas informée.",
        "Un champ en bas du menu envoie un message privé sans quitter la page. Il est chiffré de bout en bout comme tous les autres.",
      ]],
      ['Serveurs et communautés', [
        "Un serveur héberge plusieurs communautés, et l'application l'indique maintenant. Chacune a ses membres, ses rôles et ses permissions, séparés de ceux du serveur.",
        "Le SuperAdmin décide qui peut créer une communauté, et peut envoyer une invitation pour cela seulement. La personne invitée ne voit pas les autres communautés.",
        "Le SuperAdmin peut limiter les membres, le stockage, la taille des fichiers et la qualité de diffusion d'une communauté. Les admins de celle-ci peuvent seulement descendre plus bas.",
        "Avec une option désactivée au départ, le SuperAdmin peut rejoindre n'importe quelle communauté. Ses admins en sont informés à chaque fois. Les salons privés demandent toujours une invitation, et les messages privés restent fermés.",
        "Les admins et modérateurs du serveur n'ont plus de pouvoir dans les communautés grâce à ce rang. Les membres concernés au moment de la mise à jour y ont reçu un rôle Admin ou Modérateur à la place.",
        'Les règles des forums sont maintenant fixées par chaque communauté.',
      ]],
      ['Appels et messages', [
        "Salon AFK : cochez la case dans les paramètres d'un salon vocal et choisissez une durée. Les personnes qui ne parlent pas pendant ce temps y sont déplacées, et aucun micro n'y fonctionne. Celles qui partagent leur écran ou regardent une diffusion restent où elles sont.",
        "Un bouton @ à côté du champ de message montre qui peut être mentionné. Les rôles que vous ne pouvez pas mentionner sont grisés, avec la raison.",
      ]],
      ["L'application", [
        "Choisissez ce que fait la croix de fermeture : quitter, réduire dans la barre des tâches, ou réduire dans l'icône près de l'horloge.",
        "L'icône près de l'horloge devient verte quand quelqu'un parle dans votre salon vocal.",
        'Les paramètres ont deux boutons : Enregistrer garde la page ouverte, Enregistrer et fermer la ferme.',
        "Ces notes s'affichent une fois après chaque mise à jour. Vous pouvez les rouvrir dans les paramètres, sous Application.",
      ]],
      ['Modèles', [
        'Zeltragh est nouveau : une ville en papier découpé dans la neige.',
        'Rupture est nouveau : une journée de pêche sous un arc-en-ciel, avec fierté.',
        "Le modèle vert qui s'appelait Zeltragh est maintenant Lucky-extra. Si vous l'utilisez, votre apparence ne change pas.",
      ]],
    ],
  },
};
