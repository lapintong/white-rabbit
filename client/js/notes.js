// The patch notes of this version, in both languages. They are shown in the app after an update, and scripts/notes.js
// puts the same text on the release page. Replace them with every release.
export const NOTES = {
  version: '1.1.1',
  en: {
    title: "What's new in White Rabbit 1.1.1",
    intro: 'A fresh look, keyboard shortcuts, a Stream Deck plugin, link previews, and pictures wherever you want them in a forum post.',
    parts: [
      ['The look', [
        'The whole app has clearer spacing, text sizes and buttons, and everything you can press reacts to the mouse and the keyboard in the same way.',
        'On a phone, buttons are large enough for a finger and the page bar leaves room for its name. Your template and colors stay as they are.',
      ]],
      ['Shortcuts and Stream Deck', [
        'Settings, Shortcuts: give every action a key or a combination, also each sound of the soundboard. In the desktop app, each can work while a game is in front.',
        'Stream Deck: a plugin puts White Rabbit on its keys, with a layout for each model. On the Stream Deck +, the dials set the volume of your microphone, of White Rabbit, of a person in the channel and of the soundboard.',
        'Click a key in the app to change what it does. The soundboard has a button that sends your sounds to the Stream Deck.',
        'The Stream Deck part has not been tried on a real Stream Deck yet, only on a simulated one. Please tell us if something does not work on yours.',
      ]],
      ['Messages and forum', [
        'Links in channels and forums show a card with title, text and picture. Your server fetches the page and sees that link, but keeps no record of it. You can turn previews off for your links, and there are none in direct messages.',
        'Pictures in a forum post stand where you put them: drag them, and the text flows around. Drag a corner to change the size.',
        'A right click in a text box offers cut, copy, paste and select all.',
      ]],
      ['Voice channels', [
        'Drag someone to another voice channel, or use Move to in their menu. A new permission allows it, and only between people with the same role or for the one with the higher role.',
        'The SuperAdmin is only moved by the roles and people they chose in their profile.',
      ]],
      ['Server and community', [
        'The administration of the server and the settings of a community no longer mix. Each page says what it is about.',
        'The ranks of the server have names of their own: server assistant and server manager. Roles only exist in communities.',
        'The permissions of a person open in a window that says which role gives each one.',
        "If the last update gave your community copies of the Admin and Moderator ranks, its owner is asked once what to do with them.",
      ]],
      ['The icon beside the clock', [
        'Its menu mutes your microphone, mutes all sound of White Rabbit, leaves the voice channel or quits. Muting the sound closes the microphone too, and you can open it again by itself.',
        'It turns green only while the others hear your own voice.',
      ]],
      ['Fixed', [
        'Files added while editing a forum post no longer disappear after a day.',
        'The desktop app on Windows and Linux fetched a word list from Google at its start, for a spell checker that it does not use. It no longer does.',
      ]],
    ],
  },
  fr: {
    title: 'Nouveautés de White Rabbit 1.1.1',
    intro: "Une nouvelle apparence, des raccourcis clavier, un plugin Stream Deck, des aperçus de liens, et des images placées où vous voulez dans un message de forum.",
    parts: [
      ["L'apparence", [
        "Toute l'application a des espacements, des tailles de texte et des boutons plus clairs, et tout ce qui se clique réagit de la même façon à la souris et au clavier.",
        "Sur un téléphone, les boutons sont assez grands pour un doigt et la barre laisse de la place au nom de la page. Votre modèle et vos couleurs restent les mêmes.",
      ]],
      ['Raccourcis et Stream Deck', [
        "Paramètres, Raccourcis : donnez une touche ou une combinaison à chaque action, et aussi à chaque son de la soundboard. Dans l'application de bureau, chacune peut fonctionner quand un jeu est au premier plan.",
        "Stream Deck : un plugin place White Rabbit sur ses touches, avec une disposition pour chaque modèle. Sur le Stream Deck +, les molettes règlent le volume de votre micro, de White Rabbit, d'une personne du salon et de la soundboard.",
        "Cliquez sur une touche dans l'application pour changer son rôle. La soundboard a un bouton qui envoie vos sons au Stream Deck.",
        "La partie Stream Deck n'a pas encore été essayée sur un vrai Stream Deck, seulement sur une simulation. Merci de nous signaler ce qui ne fonctionne pas sur le vôtre.",
      ]],
      ['Messages et forum', [
        "Les liens dans les salons et les forums affichent une carte avec titre, texte et image. Votre serveur va chercher la page et voit ce lien, mais n'en garde aucune trace. Vous pouvez désactiver les aperçus pour vos liens, et il n'y en a pas dans les messages privés.",
        "Les images d'un message de forum se placent où vous voulez : faites-les glisser, et le texte les contourne. Tirez un coin pour changer leur taille.",
        'Un clic droit dans une zone de texte propose couper, copier, coller et tout sélectionner.',
      ]],
      ['Salons vocaux', [
        "Faites glisser une personne vers un autre salon vocal, ou utilisez Déplacer vers dans son menu. Une nouvelle permission le permet, seulement entre personnes de même rôle ou pour celle qui a le rôle le plus élevé.",
        "Le SuperAdmin n'est déplacé que par les rôles et les personnes choisis dans son profil.",
      ]],
      ['Serveur et communauté', [
        "L'administration du serveur et les paramètres d'une communauté ne se mélangent plus. Chaque page indique ce qu'elle concerne.",
        "Les rangs du serveur ont leurs propres noms : aide du serveur et responsable du serveur. Les rôles n'existent que dans les communautés.",
        "Les permissions d'une personne s'ouvrent dans une fenêtre qui indique quel rôle donne chacune d'elles.",
        "Si la dernière mise à jour a donné à votre communauté des copies des rangs Admin et Modérateur, son propriétaire choisit une fois ce qu'elles deviennent.",
      ]],
      ["L'icône près de l'horloge", [
        "Son menu coupe votre micro, coupe tout le son de White Rabbit, quitte le salon vocal ou ferme l'application. Couper le son ferme aussi le micro, que vous pouvez rouvrir séparément.",
        "Elle ne devient verte que lorsque les autres entendent votre propre voix.",
      ]],
      ['Corrigé', [
        "Les fichiers ajoutés en modifiant un message de forum ne disparaissent plus après un jour.",
        "Au démarrage, l'application de bureau sous Windows et Linux téléchargeait une liste de mots chez Google, pour un correcteur orthographique qu'elle n'utilise pas. Elle ne le fait plus.",
      ]],
    ],
  },
};
