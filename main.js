document.addEventListener('DOMContentLoaded', () => {
    // 1. Copy Email to Clipboard Feature
    const emailCard = document.getElementById('email-card');
    const toast = document.getElementById('toast');
    let toastTimeout;

    emailCard.addEventListener('click', async () => {
        const email = emailCard.getAttribute('data-email');
        
        try {
            await navigator.clipboard.writeText(email);
            showToast();
        } catch (err) {
            console.error('Failed to copy text: ', err);
            // Fallback for older browsers
            const textArea = document.createElement('textarea');
            textArea.value = email;
            document.body.appendChild(textArea);
            textArea.select();
            try {
                document.execCommand('copy');
                showToast();
            } catch (err) {
                console.error('Fallback copy failed', err);
            }
            document.body.removeChild(textArea);
        }
    });

    // Handle Keyboard Accessibility for Email Card
    emailCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            emailCard.click();
        }
    });

    function showToast() {
        toast.classList.add('show');
        
        // Change tooltip text temporarily
        const tooltip = emailCard.querySelector('.tooltip');
        const originalText = tooltip.textContent;
        tooltip.textContent = 'Copied!';
        
        clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                tooltip.textContent = originalText;
            }, 300);
        }, 3000);
    }

    // 2. Contact Form Handling (Web3Forms AJAX Submission)
    const contactForm = document.getElementById('contact-form');
    const submitBtn = contactForm.querySelector('.submit-btn');
    
    contactForm.addEventListener('submit', async (e) => {
        e.preventDefault(); // Prevent page reload
        
        const btnText = submitBtn.querySelector('span');
        const originalBtnText = btnText.textContent;
        
        // Visual feedback during sending
        submitBtn.style.opacity = '0.7';
        submitBtn.style.pointerEvents = 'none';
        btnText.textContent = 'Sending...';
        
        const formData = new FormData(contactForm);
        const object = Object.fromEntries(formData);
        
        // Prevent actual submission if key is not set
        if (object.access_key === 'YOUR_WEB3FORMS_ACCESS_KEY_HERE') {
            setTimeout(() => {
                submitBtn.style.opacity = '1';
                submitBtn.style.background = 'var(--primary)';
                btnText.textContent = 'Simulated Send!';
                
                toast.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg> Add Web3Forms key to send real emails!`;
                toast.classList.add('show');
                
                setTimeout(() => {
                    toast.classList.remove('show');
                    submitBtn.style.background = 'var(--text-main)';
                    btnText.textContent = originalBtnText;
                    submitBtn.style.pointerEvents = 'all';
                    setTimeout(() => {
                        toast.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Email copied to clipboard!`;
                    }, 400);
                }, 4000);
            }, 1000);
            return;
        }

        const json = JSON.stringify(object);

        try {
            const response = await fetch('https://api.web3forms.com/submit', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: json
            });
            
            const result = await response.json();
            
            if (response.status == 200) {
                // Success
                submitBtn.style.background = '#10b981'; // Green
                btnText.textContent = 'Message Sent!';
                contactForm.reset();
            } else {
                // Error from Web3Forms
                console.error(result.message);
                submitBtn.style.background = '#ef4444'; // Red
                btnText.textContent = 'Error sending';
            }
        } catch (error) {
            console.error(error);
            submitBtn.style.background = '#ef4444'; // Red
            btnText.textContent = 'Network Error';
        } finally {
            submitBtn.style.opacity = '1';
            
            // Reset button after 3 seconds
            setTimeout(() => {
                submitBtn.style.background = 'var(--text-main)';
                btnText.textContent = originalBtnText;
                submitBtn.style.pointerEvents = 'all';
            }, 3000);
        }
    });
});
