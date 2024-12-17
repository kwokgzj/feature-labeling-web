var simpleAlert = {
    alertBox: document.getElementById('alertBox'),
    overlay: document.getElementById('alertOverlay'),
    title: document.getElementById('alertTitle'),
    content: document.getElementById('alertContent'),
    buttons: document.getElementById('alertButtons'),

    show(options = {}) {
        this.title.textContent = options.title || '提示';
        this.content.textContent = options.content || '';
        this.buttons.innerHTML = '';

        // 添加按钮
        options.buttons.forEach(btn => {
            const button = document.createElement('button');
            button.textContent = btn.text;
            button.className = `alert-button ${btn.className || ''}`;
            button.onclick = () => {
                this.hide();
                btn.onClick && btn.onClick();
            };
            this.buttons.appendChild(button);
        });

        this.overlay.style.display = 'block';
        this.alertBox.style.display = 'block';
        this.alertBox.classList.add('fade-in');
        this.overlay.classList.add('fade-in');
    },

    hide() {
        this.alertBox.classList.add('fade-out');
        this.overlay.classList.add('fade-out');

        setTimeout(() => {
            this.alertBox.style.display = 'none';
            this.overlay.style.display = 'none';
            this.alertBox.classList.remove('fade-in', 'fade-out');
            this.overlay.classList.remove('fade-in', 'fade-out');
        }, 300);
    },

    alert(message, title = '提示') {
        this.show({
            title: title,
            content: message,
            buttons: [{
                text: '确定',
                className: 'alert-confirm',
                onClick: () => {
                }
            }]
        });
    },

    confirm(message, onConfirm, onCancel, title = '确认') {
        this.show({
            title: title,
            content: message,
            buttons: [
                {
                    text: '取消',
                    className: 'alert-cancel',
                    onClick: onCancel
                },
                {
                    text: '确定',
                    className: 'alert-confirm',
                    onClick: onConfirm
                }
            ]
        });
    }
};

// 点击遮罩层关闭弹窗
document.getElementById('alertOverlay').onclick = () => {
    simpleAlert.hide();
};